// Courses, bundles, therapists, lectures, quizzes, live streams. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, del, uploadForm } from './transport';
import type { AR, CourseDocumentTier, CourseDocument } from '../apiTypes';

const certificateQuery = (choice?: { certificates: 'keep' | 'move'; moveTo?: string }) => choice
  ? `?certificates=${choice.certificates}${choice.moveTo ? `&moveTo=${encodeURIComponent(choice.moveTo)}` : ''}`
  : '';

export const catalogApi = {
  // ── The three PDFs of a course, each opened by what the client has paid (api/routes/course-documents.js) ──
  listCourseDocuments: (courseId: string) => apiFetch<{ documents: CourseDocument[] }>(`/admin/courses/${encodeURIComponent(courseId)}/documents`, {}, A),
  uploadCourseDocument: (courseId: string, tier: CourseDocumentTier, file: File, title: string) => {
    const form = new FormData();
    form.append('title', title);
    form.append('pdf', file, file.name);
    return uploadForm<{ ok: boolean; document: CourseDocument }>(`/admin/courses/${encodeURIComponent(courseId)}/documents/${tier}`, form);
  },
  removeCourseDocument: (courseId: string, tier: CourseDocumentTier) => apiFetch<{ ok: boolean }>(`/admin/courses/${encodeURIComponent(courseId)}/documents/${tier}`, { method: 'DELETE' }, A),
  // ── List (read) ──
  listAllCourses:          (limit = 500)  => apiFetch<AR[]>(`/admin/courses?limit=${limit}`, {}, A),
  // Every course, hidden ones too, for an employee without the courses screen (their payment and client lists).
  listStaffCourses:        ()             => apiFetch<AR[]>('/staff/courses', {}, A),
  listAllTherapists:       ()             => apiFetch<AR[]>('/admin/therapists', {}, A),
  // ── Courses ──
  saveCourse:    (o: AR) => post('/admin/courses', o),
  // A course or track with certificates is deleted with a choice: keep their name, or move them to another course or track (api/lib/catalogItemDelete.js).
  certificateImpact: (kind: 'course' | 'bundle', id: string) => apiFetch<{ issued: number; requested: number; total: number }>(`/admin/${kind === 'course' ? 'courses' : 'bundles'}/${encodeURIComponent(id)}/certificate-impact`, {}, A),
  deleteCourse:  (id: string, choice?: { certificates: 'keep' | 'move'; moveTo?: string }) => del(`/admin/courses/${id}${certificateQuery(choice)}`),
  // ── Bundles ──
  listAllBundles: (limit = 200) => apiFetch<AR[]>(`/admin/bundles?limit=${limit}`, {}, A),
  saveBundle:    (o: AR) => post('/admin/bundles', o),
  deleteBundle:  (id: string, choice?: { certificates: 'keep' | 'move'; moveTo?: string }) => del(`/admin/bundles/${id}${certificateQuery(choice)}`),
  // ── Therapists ──
  saveTherapist:   (o: AR) => post('/admin/therapists', o),
  deleteTherapist: (id: string) => del(`/admin/therapists/${id}`),
  // ── Testimonials ──
  saveTestimonial:   (o: AR) => post('/admin/testimonials', o),
  deleteTestimonial: (id: string | number) => del(`/admin/testimonials/${id}`),
  // ── Lectures ──
  // Every lecture with its video, drafts included — the editor reads these (needs manage_lectures).
  listAdminLectures: (limit = 5000, offset = 0) => apiFetch<AR[]>(`/admin/lectures?limit=${limit}&offset=${offset}`, {}, A),
  saveLecture:   (o: AR) => post('/admin/lectures', o),
  deleteLecture: (id: string) => del(`/admin/lectures/${id}`),
  // ── Chapters ──
  saveChapter:   (o: AR) => post('/admin/chapters', o),
  deleteChapter: (id: string) => del(`/admin/chapters/${id}`),
  // ── Quizzes ──
  saveQuiz:   (o: AR) => post('/admin/quizzes', o),
  deleteQuiz: (id: string) => del(`/admin/quizzes/${id}`),
  // ── Live Streams ──
  // the answer carries the link the system made when the live was saved with none (api/routes/core/catalog.js)
  saveLiveStream:   (o: AR) => apiFetch<{ ok: boolean; id?: string; streamUrl?: string; systemMade?: boolean }>('/admin/live-streams', { method: 'POST', body: JSON.stringify(o) }, A),
  getRoomMaker:     () => apiFetch<{ configured: boolean; provider: 'zoom' | 'google_meet' | null }>('/admin/live-streams/room-maker', {}, A),
  deleteLiveStream: (id: string) => del(`/admin/live-streams/${id}`),
};
