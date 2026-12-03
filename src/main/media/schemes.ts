import { protocol } from 'electron';
import { MEDIA_SCHEME, THUMB_SCHEME } from '../../shared/media';

/** Custom schemes for thumbnails and media. Must run before app ready. */
export function registerMediaSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: THUMB_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}
