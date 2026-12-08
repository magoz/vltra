import type { MetadataRoute } from 'next'
import { webManifest } from '@/platform/vite/web-manifest'

/** The manifest (`platform/vite/web-manifest.ts`, shared with the Vite build). */
export default function manifest(): MetadataRoute.Manifest {
  return { ...webManifest, icons: [...webManifest.icons] }
}
