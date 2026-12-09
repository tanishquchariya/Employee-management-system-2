# S3 bucket policy for stored documents and photographs

**Review this before pointing the application at a real bucket.** A wrong
default here is invisible until someone else finds it.

Region: **ap-south-1**.

Four object namespaces — offer letters and completion certificates from the
Trainees module, employee photographs, and employee personnel documents:

```
trainees/offer-letters/<64-hex>.pdf
trainees/certificates/<64-hex>.pdf
employees/avatars/<64-hex>.{png,jpg}
employees/documents/<64-hex>.{pdf,png,jpg,docx}
```

The 64-hex segment is `crypto.randomBytes(32)`.

**There is no subject id in the key, and that is the change.** Keys used to be
`trainees/offer-letters/<traineeId>/<random>.pdf`. The random segment already
made them unguessable, so the argument for keeping the id was that it was
harmless and helped operators — and it is not harmless. A presigned URL carries
the whole key in plain sight: anyone sent one, forwarded one, or reading one out
of a log or a browser history learns **whose document it is**, and goes on
knowing that after the URL expires and the object is unreachable. The disclosure
outlives the access. The key now says only what KIND of thing it is, which is
what the lifecycle rules need; the key-to-subject mapping lives in the database,
which is the authority on it anyway.

The extension is derived from the file's IDENTIFIED type, never from the name
the client sent.

---

## 1. Block all public access — account and bucket level

Set all four Block Public Access flags **on**. Nothing in this bucket is ever
public. The verification page does not read from the bucket; it reads the
`renderedBody` frozen on the certificate record, so public access buys nothing
and risks everything.

```
BlockPublicAcls:       true
IgnorePublicAcls:      true
BlockPublicPolicy:     true
RestrictPublicBuckets: true
```

## 2. Bucket policy — deny unencrypted and insecure writes

This policy adds *denials*. Access itself comes from the application's IAM role
(section 3), not from the bucket policy — granting access here as well is how a
bucket ends up readable by a principal nobody remembers adding.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DenyInsecureTransport",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": [
        "arn:aws:s3:::BUCKET_NAME",
        "arn:aws:s3:::BUCKET_NAME/*"
      ],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } }
    },
    {
      "Sid": "DenyUnencryptedObjectUploads",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::BUCKET_NAME/*",
      "Condition": {
        "StringNotEquals": { "s3:x-amz-server-side-encryption": "AES256" }
      }
    },
    {
      "Sid": "DenyWritesOutsideDocumentNamespaces",
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:PutObject",
      "NotResource": [
        "arn:aws:s3:::BUCKET_NAME/trainees/offer-letters/*",
        "arn:aws:s3:::BUCKET_NAME/trainees/certificates/*",
        "arn:aws:s3:::BUCKET_NAME/employees/avatars/*",
        "arn:aws:s3:::BUCKET_NAME/employees/documents/*"
      ]
    }
  ]
}
```

The application sets `ServerSideEncryption: 'AES256'` on every `PutObject`, so
the second statement is a backstop rather than the mechanism — it holds even if
that line is ever removed from the code. `tests/verify-storage.mjs` also asserts the line
is present.

## 3. IAM policy for the application role

Least privilege, and scoped to the document prefixes. Note there is **no
`s3:ListBucket`**: the application never enumerates objects, it only ever
addresses a key it already holds in a database record. Without List, a
compromised credential cannot discover what else is in the bucket.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DocumentObjectAccess",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": [
        "arn:aws:s3:::BUCKET_NAME/trainees/offer-letters/*",
        "arn:aws:s3:::BUCKET_NAME/trainees/certificates/*",
        "arn:aws:s3:::BUCKET_NAME/employees/avatars/*",
        "arn:aws:s3:::BUCKET_NAME/employees/documents/*"
      ]
    }
  ]
}
```

**`s3:DeleteObject` is worth a decision.** It is included so that replacing a
document does not leave orphans. If you would rather documents be immutable
once uploaded — defensible for anything that has been issued to a person — drop
it and rely on versioning plus lifecycle rules instead. Say which and I will
make the code match. It now has one caller: replacing a photograph deletes the
object the record previously pointed at, **after** the record points at the new
one. The other order would mean a failure between the two steps loses the
photograph rather than leaving an orphan, and an orphan costs storage while a
broken reference costs the thing itself.

Credentials are **not** read from the application's own configuration. The SDK
resolves them through the standard chain — IAM role first. There is no
`S3_ACCESS_KEY` variable on purpose: a config slot for an access key is an
invitation to commit one.

## 4. CORS — probably not needed at all any more

**The browser no longer uploads directly, so no CORS rule is required for
writes.** Uploads go through the API: `express.raw` accepts the bytes, the
leading bytes are compared against a magic-number table, and only an identified
file is written. A presigned PUT cannot do that — the server never sees the
file, and pinning a content type into the signature makes the bucket *store* the
object with that type, not *be* that type. An HTML document with a script tag,
uploaded as `application/pdf`, satisfied every check that existed.

Reads are presigned GETs that the browser follows as an image load or a
navigation. Neither is a CORS request, so no rule is needed for those either.

Add a CORS rule only if something is ever made to `fetch()` an object URL
directly — and if you do, scope it to `GET`, to the application's exact origin,
and never `"*"`.

## 5. Lifecycle and versioning

- **Versioning: on.** An overwritten or deleted document is recoverable. These
  are documents issued to people; losing one to a mis-click is not acceptable.
- **Abort incomplete multipart uploads after 7 days.** Otherwise failed uploads
  accumulate as billable, invisible partial objects. (The application does not
  currently use multipart — every upload is a single `PutObject` under 10 MB —
  so this rule protects against a future change and against anything else ever
  writing to the bucket, not against today's code.)
- **No expiry rule on current versions.** An internship certificate has no
  natural end of life. Set a retention period only if legal advises one.

## 6. What this design deliberately does not do

- **No malware scanning.** Bytes now pass through the API, so there IS a host to
  scan on — but nothing scans. What exists is format identification, which
  answers "is this the kind of file it claims to be" and not "is this file
  safe". A genuine, well-formed PDF carrying an exploit is accepted. If scanning
  is required, an S3 event trigger that quarantines on upload is the shape, and
  it should be decided before real documents are accepted.

- **No validation beyond the first 512 bytes**, except for DOCX. The magic-number
  check reads the head of the file. A PNG whose header is correct and whose body
  is malformed is stored; the browser will simply fail to render it. A DOCX is a
  ZIP, so its entry names are read from the central directory: it must hold
  `[Content_Types].xml` and a `word/` part, and macro-enabled Word, Excel,
  PowerPoint, JAR and plain ZIP archives are refused.
- **No public object URLs, ever.** Every read is a short-lived presigned GET
  (120s default) issued only after a permission check. Document reads are forced
  to `Content-Disposition: attachment` so a PDF cannot render inline in a trusted
  origin; a photograph is deliberately NOT forced to attachment, because it is
  rendered in an `<img>` tag and an attachment disposition would download it
  instead. The safety of the photograph read rests on the format check having
  already refused anything that is not a PNG or a JPEG.

- **Responses carrying a presigned URL are `private, no-store`.** The URL is a
  credential: anyone holding it can read the object until it expires. A shared
  proxy caching that response would hand one person's signed URL to the next
  caller.
- **No original filenames.** They are attacker-controlled, can contain path
  separators or null bytes, and carry nothing the record does not already hold.

## 7. Configuration

```
S3_BUCKET=                     # required to enable storage
S3_REGION=                     # required to enable storage
S3_ENDPOINT=                   # only for S3-compatible providers (MinIO, R2)
S3_FORCE_PATH_STYLE=false      # most S3-compatible providers need true
S3_UPLOAD_URL_TTL_SECONDS=300  # unused: there is no presigned upload any more
S3_DOWNLOAD_URL_TTL_SECONDS=120
S3_MAX_UPLOAD_BYTES=10485760   # 10 MB — the global ceiling
```

Per-kind caps apply on top of the global ceiling, and the smaller of the two
wins. Today: `EMPLOYEE_AVATAR` is 2 MB. A cap large enough for the biggest thing
anyone might upload is not a cap on anything else.

Per-kind ACCEPTED TYPES apply too, and they are a filter over the magic-number
table rather than a second list: a photograph accepts image types only, an offer
letter accepts PDF only. The first version of this used every identifiable type
for both, so the photograph endpoint accepted a PDF — which passes the format
check, stores cleanly, and renders as a broken image in every `<img>` in the
application.

Storage is **optional**. With `S3_BUCKET` and `S3_REGION` unset the application
boots normally and every other feature works; only document upload and download
refuse, with a message naming the missing variables.
