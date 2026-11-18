// The community page's small rules: the colour of a tag (a tag the page has no colour for gets the neutral one — never an inherited property), the posts the
// «أكثر النقاشات» list shows (only what a visitor may see, most liked first) and how many events are still to come. Pure, so each is tested.
import { visiblePosts } from './useCommunityActions';

export const TAG_COLORS: Record<string, string> = {
  'نقاش حالة': 'bg-primary-50 text-primary-700 border-primary-100',
  'مشاركة علمية': 'bg-gold-pale/15 text-gold-deep border-gold/30',
  'نقاش عام': 'bg-paper text-muted-strong border-line',
  'استفسار': 'bg-white text-ink border-line-deep',
  'موارد': 'bg-gold-pale/15 text-gold-deep border-gold/30',
  'تجربة شخصية': 'bg-primary-50 text-primary-800 border-primary-100',
};
export const getTagColor = (tag: string): string => (Object.prototype.hasOwnProperty.call(TAG_COLORS, tag) ? TAG_COLORS[tag] : 'bg-paper text-muted-strong border-line');

/** The most liked posts among those a visitor may see — a post waiting for approval or rejected is not listed, nor its title shown. */
export function topPosts<T extends { status?: string; isOwner?: boolean; pinned?: boolean; tag?: string; likes: number }>(posts: T[], count = 4): T[] {
  return [...visiblePosts(posts, 'الكل')].sort((a, b) => b.likes - a.likes).slice(0, count);
}

export const upcomingCount = <E,>(events: E[], isUpcoming: (event: E) => boolean): number => events.filter(event => isUpcoming(event)).length;
