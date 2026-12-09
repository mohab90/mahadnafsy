import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Course, Bundle, Therapist, TestimonialItem,
  CourseLectureItem, CourseChapterItem,
  CommunityPostItem, CommunityLibraryItem, CommunityVideoItem, CommunityEventItem,
} from '../../types';
import { mysqlCatalog } from '../../lib/mysqlapi';
import { loadPublicBootstrap } from '../../lib/publicBootstrap';
import { configureGoogleAds } from '../../lib/tracking';

interface CatalogDataArgs {
  initialCourses: Course[];
  initialBundles: Bundle[];
  initialTherapists: Therapist[];
  initialTestimonials: TestimonialItem[];
  isAdmin: boolean;
  authUserUid: string | undefined;
  /** The screens that show the bulk lectures and chapters (the student dashboard) asked for them. */
  curriculumWanted: boolean;
  mergeContent: (data: Record<string, string>) => void;
  setLectures: React.Dispatch<React.SetStateAction<CourseLectureItem[]>>;
  setChapters: React.Dispatch<React.SetStateAction<CourseChapterItem[]>>;
  setCommunityPosts: React.Dispatch<React.SetStateAction<CommunityPostItem[]>>;
  setCommunityLibraryItems: React.Dispatch<React.SetStateAction<CommunityLibraryItem[]>>;
  setCommunityVideos: React.Dispatch<React.SetStateAction<CommunityVideoItem[]>>;
  setCommunityEvents: React.Dispatch<React.SetStateAction<CommunityEventItem[]>>;
}

/**
 * Catalog domain: courses/bundles/therapists/testimonials, plus the combined
 * public catalog+community loading effect (they were fetched together in one
 * effect pre-extraction — kept together here since splitting the fetch would
 * mean splitting `catalogLoadedRef`, which guards all of it firing exactly once).
 */
export function useCatalogData({
  initialCourses, initialBundles, initialTherapists, initialTestimonials,
  isAdmin, authUserUid, curriculumWanted, mergeContent,
  setLectures, setChapters,
  setCommunityPosts, setCommunityLibraryItems, setCommunityVideos, setCommunityEvents,
}: CatalogDataArgs) {
  const [courses, setCourses] = useState<Course[]>(initialCourses);
  const [bundles, setBundles] = useState<Bundle[]>(initialBundles);
  const [therapists, setTherapists] = useState<Therapist[]>(initialTherapists);
  const [testimonials, setTestimonials] = useState<TestimonialItem[]>(initialTestimonials);
  const [remoteReady, setRemoteReady] = useState(false);
  const [catalogFailed, setCatalogFailed] = useState(false);
  // One fetch, the first time a screen actually wants community content.
  const communityLoadedRef = useRef(false);
  const loadCommunity = useCallback(async () => {
    if (communityLoadedRef.current) return;
    communityLoadedRef.current = true;
    const [posts, library, videos, events] = await Promise.allSettled([
      mysqlCatalog.listCommunityPosts(),
      mysqlCatalog.listCommunityLibrary(),
      mysqlCatalog.listCommunityVideos(),
      mysqlCatalog.listCommunityEvents(),
    ]);
    if (posts.status === 'fulfilled' && posts.value.length > 0) {
      setCommunityPosts((posts.value as unknown as CommunityPostItem[])
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')));
    }
    if (library.status === 'fulfilled' && library.value.length > 0) {
      setCommunityLibraryItems(library.value as unknown as CommunityLibraryItem[]);
    }
    if (videos.status === 'fulfilled' && videos.value.length > 0) {
      setCommunityVideos(videos.value as unknown as CommunityVideoItem[]);
    }
    if (events.status === 'fulfilled' && events.value.length > 0) {
      setCommunityEvents((events.value as unknown as CommunityEventItem[])
        .sort((a, b) => (b.eventDate || b.dateLabel || '').localeCompare(a.eventDate || a.dateLabel || '')));
    }
  }, [setCommunityPosts, setCommunityLibraryItems, setCommunityVideos, setCommunityEvents]);
  // Guards the public catalog/community load (below) so it fires its ~12 API
  // calls exactly ONCE per page load. authUser resolves asynchronously and
  // its identity can change (undefined -> null, or null -> a real uid) several
  // times before settling — without this guard, every one of those transitions
  // re-ran the entire courses/bundles/therapists/testimonials/community/
  // lectures/chapters fetch sequence from scratch (measured: 3x duplicate
  // network waterfall on every page load).
  const catalogLoadedRef = useRef(false);

  // ── Community + catalog loader (public, non-admin) ──────────────────────────
  // Ready means the catalog has actually answered. It was set before the first
  // request left, so a visitor landing on a bundle page from an ad read
  // «المسار غير موجود» until the list arrived — and for good when it failed.
  // A failure is reported as such (catalogFailed + retryCatalog), not as "missing".
  const loadCatalog = useCallback(async (fresh = false) => {
    // One request for the texts, courses, tracks, therapists and testimonials (and the prices and payment state the pages ask for later). A visitor the panel
    // serves (admin) needs only the texts. A piece the server could not answer is asked of its own route, as before.
    const boot = isAdmin ? null : await loadPublicBootstrap(fresh);
    // The site's own words and the marketing pop-up come with the content, for everyone. They were fetched inside the
    // non-admin branch below, so an owner or a staff member looking at the live site — to check the pop-up they had just
    // switched on, through «معاينة» — saw the built-in defaults and no pop-up at all: «مش شغال ومش بيظهر».
    const contentLoad = (boot?.content ? Promise.resolve(boot.content) : mysqlCatalog.getSiteContent()).then((remote) => {
      if (remote && typeof remote === 'object' && Object.keys(remote).length > 0) {
        mergeContent(remote);
        configureGoogleAds(remote as Record<string, string>);
      }
    }).catch(() => { /* graceful — defaults remain */ });

    let failed = false;
    // Admin catalog is loaded by the admin app. Non-admin guests load via MySQL.
    if (!isAdmin) {
      try {
        // ── Batch A: courses/bundles/testimonials/therapists ──────────────────
        const [cRes, bRes, thRes, testRes] = await Promise.allSettled([
          boot?.courses ?? mysqlCatalog.listCourses(200),
          boot?.bundles ?? mysqlCatalog.listBundles(100),
          boot?.therapists ?? mysqlCatalog.listTherapists(100),
          boot?.testimonials ?? mysqlCatalog.listTestimonials(),
        ]);
        if (cRes.status === 'fulfilled' && cRes.value.length > 0)
          setCourses((cRes.value as unknown as Course[]).sort((a, b) => {
            const so = ((a as any).sortOrder ?? 9999) - ((b as any).sortOrder ?? 9999);
            if (so !== 0) return so;
            return (b.createdAt || b.id || '').localeCompare(a.createdAt || a.id || '');
          }));
        if (bRes.status === 'fulfilled' && bRes.value.length > 0)
          setBundles(bRes.value as unknown as Bundle[]);
        if (thRes.status === 'fulfilled' && thRes.value.length > 0)
          setTherapists(thRes.value as unknown as Therapist[]);
        if (testRes.status === 'fulfilled' && testRes.value.length > 0)
          setTestimonials(testRes.value as unknown as TestimonialItem[]);
        // Courses and bundles are what the pages decide "not found" on.
        failed = cRes.status === 'rejected' || bRes.status === 'rejected';
        // Lectures/chapters are NOT loaded here — see the login-gated effect
        // below. Anonymous visitors never need the full ~530 KB lecture list.
      } catch { failed = true; }
    }
    await contentLoad;
    setCatalogFailed(failed);
    setRemoteReady(true);
  // mergeContent is a plain closure over a ref; it does not change what loads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  const retryCatalog = useCallback(() => {
    setCatalogFailed(false);
    setRemoteReady(false);
    void loadCatalog(true);
  }, [loadCatalog]);

  useEffect(() => {
    // authUser resolves asynchronously (undefined -> null/uid), which can re-fire this
    // effect 2-3x before settling. Without this guard each firing re-ran the ENTIRE
    // catalog+community fetch sequence (~12 requests, incl. all 5000 lectures) from
    // scratch — tripling page-load network traffic. Only the first firing loads data;
    // later firings (e.g. auth churn, isAdmin resolving) are no-ops here.
    if (catalogLoadedRef.current) return;
    catalogLoadedRef.current = true;

    // Community content is not loaded here. These four requests fired on
    // every page of the site for the one page that reads them, and three of the
    // four tables are empty — so they were four round trips returning `[]`
    // before every first paint. loadCommunity() below fetches them the first
    // time a screen asks.
    void loadCatalog();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUserUid, isAdmin]);

  // Bulk lectures/chapters (~530 KB) are only consumed by the logged-in student
  // dashboard, which needs per-lecture progress across every enrolled course — and
  // which asks for them (ensureStudentData in SiteDataContext); no other page does.
  // Anonymous visitors browsing the homepage/catalog never touch it, and the
  // public course page (CourseDetails) fetches its own course's lectures on
  // demand — so this loads once, only after a real user id appears, instead of
  // on every public page view. Own guard (not catalogLoadedRef) because auth
  // resolves after that guarded effect has already fired.
  const lecturesLoadedRef = useRef(false);
  useEffect(() => {
    if (isAdmin || !authUserUid || !curriculumWanted || lecturesLoadedRef.current) return;
    lecturesLoadedRef.current = true;
    (async () => {
      const [lRes, chRes] = await Promise.allSettled([
        mysqlCatalog.listLectures(5000),
        mysqlCatalog.listChapters(),
      ]);
      if (lRes.status === 'fulfilled' && (lRes.value as unknown[]).length > 0)
        setLectures(lRes.value as unknown as CourseLectureItem[]);
      if (chRes.status === 'fulfilled' && (chRes.value as unknown[]).length > 0)
        setChapters(chRes.value as unknown as CourseChapterItem[]);
    })();
  }, [isAdmin, authUserUid, curriculumWanted, setLectures, setChapters]);

  // Auto-refresh the catalog when the visitor returns to the tab, so courses/bundles
  // added or edited in the admin show up without a manual page reload. Throttled to ~15s.
  useEffect(() => {
    if (isAdmin) return;
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - last < 15000) return;
      last = Date.now();
      Promise.allSettled([mysqlCatalog.listCourses(200), mysqlCatalog.listBundles(100)]).then(([cRes, bRes]) => {
        if (cRes.status === 'fulfilled' && (cRes.value as unknown[]).length > 0)
          setCourses((cRes.value as unknown as Course[]).sort((a, b) => {
            const so = ((a as any).sortOrder ?? 9999) - ((b as any).sortOrder ?? 9999);
            if (so !== 0) return so;
            return (b.createdAt || b.id || '').localeCompare(a.createdAt || a.id || '');
          }));
        if (bRes.status === 'fulfilled' && (bRes.value as unknown[]).length > 0)
          setBundles(bRes.value as unknown as Bundle[]);
        // A first load that failed is healed by this one.
        if (cRes.status === 'fulfilled' && bRes.status === 'fulfilled') setCatalogFailed(false);
      }).catch(() => {});
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [isAdmin]);

  return {
    courses, setCourses, bundles, therapists, testimonials,
    remoteReady, catalogFailed, retryCatalog,
    loadCommunity,
  };
}
