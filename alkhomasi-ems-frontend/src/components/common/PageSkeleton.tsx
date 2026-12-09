import React from 'react';
import { Skeleton } from '../ui/Skeleton';

export interface PageSkeletonProps {
  type?: 'dashboard' | 'table' | 'cards' | 'form' | 'profile' | 'detail';
}

export const PageSkeleton: React.FC<PageSkeletonProps> = ({ type = 'table' }) => {
  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Top Header Skeleton */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-border/50">
        <div className="space-y-2">
          {/* Breadcrumb skeleton */}
          <div className="flex items-center gap-2">
            <Skeleton className="h-3 w-16" />
            <span className="text-muted-foreground/30">/</span>
            <Skeleton className="h-3 w-24" />
          </div>
          {/* Page Title skeleton */}
          <Skeleton className="h-8 w-64 sm:w-80" />
          {/* Subtitle skeleton */}
          <Skeleton className="h-4 w-48 sm:w-96" />
        </div>
        {/* Header Action Buttons skeleton */}
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-28 rounded-xl" />
          <Skeleton className="h-9 w-32 rounded-xl" />
        </div>
      </div>

      {/* Content Skeleton based on type */}
      {type === 'dashboard' && (
        <div className="space-y-6">
          {/* 4 Stat Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="p-5 rounded-2xl border bg-card/60 space-y-3">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-9 w-9 rounded-xl" />
                </div>
                <Skeleton className="h-8 w-20" />
                <Skeleton className="h-3 w-36" />
              </div>
            ))}
          </div>

          {/* 2 Grid Sections (Chart + Recent Activity) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 p-6 rounded-2xl border bg-card/60 space-y-4">
              <div className="flex items-center justify-between pb-2 border-b">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-8 w-24 rounded-lg" />
              </div>
              <Skeleton className="h-64 w-full rounded-xl" />
            </div>

            <div className="p-6 rounded-2xl border bg-card/60 space-y-4">
              <Skeleton className="h-5 w-32" />
              <div className="space-y-3 pt-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex items-center gap-3 p-2 rounded-lg border">
                    <Skeleton className="h-10 w-10 rounded-full" />
                    <div className="space-y-1.5 flex-1">
                      <Skeleton className="h-3.5 w-3/4" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {type === 'table' && (
        <div className="space-y-4">
          {/* Search & Filter Bar Skeleton */}
          <div className="p-4 rounded-2xl border bg-card/60 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3 justify-between">
              <Skeleton className="h-9 w-full sm:w-80 rounded-xl" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-9 w-28 rounded-xl" />
                <Skeleton className="h-9 w-28 rounded-xl" />
              </div>
            </div>
          </div>

          {/* Table Container Skeleton */}
          <div className="rounded-2xl border bg-card/60 overflow-hidden">
            <div className="p-4 border-b flex justify-between items-center bg-muted/30">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-24" />
            </div>
            <div className="divide-y divide-border/60">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="p-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 flex-1">
                    <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
                    <div className="space-y-2 flex-1">
                      <Skeleton className="h-4 w-1/3" />
                      <Skeleton className="h-3 w-1/4" />
                    </div>
                  </div>
                  <Skeleton className="h-6 w-20 rounded-full shrink-0" />
                  <Skeleton className="h-4 w-28 shrink-0 hidden md:block" />
                  <Skeleton className="h-8 w-20 rounded-lg shrink-0" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {type === 'cards' && (
        <div className="space-y-4">
          {/* Search bar */}
          <Skeleton className="h-10 w-full max-w-md rounded-xl" />
          {/* Cards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="p-5 rounded-2xl border bg-card/60 space-y-4">
                <div className="flex items-center gap-3">
                  <Skeleton className="h-12 w-12 rounded-full shrink-0" />
                  <div className="space-y-2 flex-1">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
                <Skeleton className="h-12 w-full rounded-lg" />
                <div className="flex items-center justify-between pt-2 border-t">
                  <Skeleton className="h-7 w-20 rounded-lg" />
                  <Skeleton className="h-7 w-24 rounded-lg" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {type === 'form' && (
        <div className="max-w-3xl mx-auto p-6 rounded-2xl border bg-card/60 space-y-6">
          <div className="space-y-2 pb-4 border-b">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-80" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-3 pt-4 border-t">
            <Skeleton className="h-10 w-24 rounded-xl" />
            <Skeleton className="h-10 w-32 rounded-xl" />
          </div>
        </div>
      )}

      {(type === 'profile' || type === 'detail') && (
        <div className="space-y-6">
          <div className="p-6 rounded-2xl border bg-card/60 flex flex-col sm:flex-row items-center gap-6">
            <Skeleton className="h-24 w-24 rounded-full shrink-0" />
            <div className="space-y-2 text-center sm:text-left flex-1">
              <Skeleton className="h-7 w-48 mx-auto sm:mx-0" />
              <Skeleton className="h-4 w-36 mx-auto sm:mx-0" />
              <Skeleton className="h-4 w-64 mx-auto sm:mx-0" />
            </div>
            <Skeleton className="h-10 w-32 rounded-xl" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="p-6 rounded-2xl border bg-card/60 space-y-4">
              <Skeleton className="h-5 w-32" />
              <div className="space-y-3">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-8 w-full rounded-lg" />
                ))}
              </div>
            </div>
            <div className="lg:col-span-2 p-6 rounded-2xl border bg-card/60 space-y-4">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-48 w-full rounded-xl" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
