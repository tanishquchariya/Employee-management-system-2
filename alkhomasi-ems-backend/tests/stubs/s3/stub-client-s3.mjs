/**
 * In-memory stand-in for `@aws-sdk/client-s3`: the commands the storage
 * service sends, kept in a shared map the suite can inspect.
 */
export const objects = (globalThis.__S3_STUB_OBJECTS__ ??= new Map());
export const sent = (globalThis.__S3_STUB_SENT__ ??= []);

class Command {
  constructor(input) { this.input = input; }
}
export class PutObjectCommand extends Command {}
export class GetObjectCommand extends Command {}
export class DeleteObjectCommand extends Command {}

export class S3Client {
  constructor(config) { this.config = config; }

  async send(command) {
    sent.push({ name: command.constructor.name, input: command.input });
    const { Key: key } = command.input;
    if (command instanceof PutObjectCommand) {
      objects.set(key, {
        body: Buffer.from(command.input.Body),
        contentType: command.input.ContentType,
        sse: command.input.ServerSideEncryption,
      });
      return {};
    }
    if (command instanceof DeleteObjectCommand) {
      if (globalThis.__S3_STUB_FAIL_DELETE__) throw new Error('stubbed delete failure');
      objects.delete(key);
      return {};
    }
    return {};
  }
}

export default { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand };
