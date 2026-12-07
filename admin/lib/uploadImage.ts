import { compressImage } from '../../shared/imageCompress';
import { mysqlAdmin } from './mysqlapi';

type PublicImageKind = 'cover' | 'gallery' | 'photo' | 'certificate';

/**
 * A picture the site shows, compressed here and stored as a file on the
 * server (api/lib/mediaImages.js); what comes back is its address.
 */
export async function uploadImage(file: File, kind: PublicImageKind): Promise<string> {
  const dataUrl = await compressImage(file, kind);
  const { url } = await mysqlAdmin.adminPost<{ url: string }>('/admin/media/images', { dataUrl, kind });
  return url;
}

export type CourseImage = { url: string; size: number; originalSize: number; onDrive: boolean };

/**
 * A course's picture (its cover, its gallery): compressed here, squeezed again on the server to the smallest WebP that still looks like it and kept on Google Drive
 * (api/lib/courseMediaDrive.js, 6 Dec 2026). `originalSize` is the file as it was picked, so the screen can say how much was saved.
 */
export async function uploadCourseImage(file: File): Promise<CourseImage> {
  const dataUrl = await compressImage(file, 'cover');
  const stored = await mysqlAdmin.adminPost<CourseImage>('/admin/media/course-images', { dataUrl });
  return { ...stored, originalSize: file.size };
}

/**
 * A lecturer's photo (7 Dec 2026, the owner: «ارفع صور المحاضرين من جديد … تقل في مساحتها وتروح علي جوجل درايف»): compressed here, squeezed on the server to about 40 KB
 * and kept on Google Drive like a course picture.
 */
export async function uploadLecturerPhoto(file: File): Promise<CourseImage> {
  const dataUrl = await compressImage(file, 'photo');
  const stored = await mysqlAdmin.adminPost<CourseImage>('/admin/media/course-images', { dataUrl, kind: 'photo' });
  return { ...stored, originalSize: file.size };
}
