-- 19 Nov 2026, «أي مسار يطلع شهادة واحدة بالمسار كله»: a track's one certificate is a course_completions row whose course_id is the TRACK's id
-- (lib/courseCompletion.js completeCourse with bundleId, since 26 Oct 2026). The foreign key to courses refused every such row, and the insert is
-- INSERT IGNORE, so the sweep only logged «could not allocate a certificate code» — no track client was ever certified. course_id holds a course or a track.
ALTER TABLE course_completions DROP FOREIGN KEY IF EXISTS fk_coursecomp_crs;
