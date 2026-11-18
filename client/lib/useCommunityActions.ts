import { useState } from 'react';
import type { CommunityPostItem } from '../types';

type Actions = {
  communityPosts: CommunityPostItem[];
  addCommunityPost: (item: CommunityPostItem) => Promise<void>;
  updateCommunityPost: (item: CommunityPostItem) => Promise<void>;
  deleteCommunityPost: (id: string) => Promise<void>;
  toggleCommunityPostLike: (id: string) => Promise<{ liked: boolean; likes: number }>;
  addCommunityPostComment: (id: string, body: string) => Promise<unknown>;
};

/**
 * What a visitor does to the discussions: like, comment, write a post (it waits for review), edit and delete their own. One action runs at a time, and a refusal says why
 * («سجّل الدخول…»). The posts themselves come from the site context.
 */
export function useCommunityActions({ communityPosts, addCommunityPost, updateCommunityPost, deleteCommunityPost, toggleCommunityPostLike, addCommunityPostComment }: Actions) {
  const [likedPosts, setLikedPosts] = useState<Set<string>>(new Set());
  const [showNewPostModal, setShowNewPostModal] = useState(false);
  const [newPost, setNewPost] = useState({ title: '', body: '', tag: 'نقاش عام' });
  const [postSubmitted, setPostSubmitted] = useState(false);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [contextMenuPostId, setContextMenuPostId] = useState<string | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editPostDraft, setEditPostDraft] = useState({ title: '', body: '', tag: 'نقاش عام' });
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleLike = async (id: string) => {
    if (actionPending) return;
    setActionPending(true);
    setActionError(null);
    try {
      const result = await toggleCommunityPostLike(id);
      setLikedPosts(prev => {
        const next = new Set(prev);
        if (result.liked) next.add(id); else next.delete(id);
        return next;
      });
    } catch {
      setActionError('تعذر حفظ الإعجاب. سجّل الدخول وتأكد من اتصالك ثم حاول مرة أخرى.');
    } finally {
      setActionPending(false);
    }
  };

  const handleSubmitComment = async (postId: string) => {
    const post = communityPosts.find(p => p.id === postId);
    const body = commentDrafts[postId];
    if (!post || !body?.trim() || actionPending) return;
    setActionPending(true);
    setActionError(null);
    try {
      await addCommunityPostComment(postId, body.trim());
      setCommentDrafts(prev => ({ ...prev, [postId]: '' }));
    } catch {
      setActionError('تعذر حفظ التعليق. سجّل الدخول وتأكد من اتصالك ثم حاول مرة أخرى.');
    } finally {
      setActionPending(false);
    }
  };

  const handleSubmitPost = async () => {
    if (!newPost.title.trim() || !newPost.body.trim() || actionPending) return;
    setActionPending(true);
    setActionError(null);
    try {
      await addCommunityPost({
        id: `cp-${Date.now()}`,
        authorName: 'مشترك',
        authorRole: 'عضو',
        authorImage: 'https://ui-avatars.com/api/?name=%D9%85%D8%B4%D8%AA%D8%B1%D9%83&background=7c3aed&color=fff&size=100',
        title: newPost.title.trim(),
        body: newPost.body.trim(),
        tag: newPost.tag,
        likes: 0,
        comments: 0,
        createdAt: 'الآن',
        status: 'pending',
      });
      setNewPost({ title: '', body: '', tag: 'نقاش عام' });
      setPostSubmitted(true);
      setTimeout(() => { setShowNewPostModal(false); setPostSubmitted(false); }, 2000);
    } catch (failure) {
      // A refusal that says why (an account with no subscription) is shown as said.
      const refused = (failure as { code?: string })?.code === 'SUBSCRIBER_REQUIRED' && failure instanceof Error;
      setActionError(refused ? failure.message : 'لم يتم حفظ المنشور. تأكد من تسجيل الدخول والاتصال ثم حاول مرة أخرى.');
    } finally {
      setActionPending(false);
    }
  };

  const handleUpdatePost = async () => {
    if (!editingPostId || !editPostDraft.title.trim() || !editPostDraft.body.trim() || actionPending) return;
    const post = communityPosts.find(p => p.id === editingPostId);
    if (!post) return;
    setActionPending(true);
    setActionError(null);
    try {
      await updateCommunityPost({ ...post, title: editPostDraft.title.trim(), body: editPostDraft.body.trim(), tag: editPostDraft.tag });
      setEditPostDraft({ title: '', body: '', tag: 'نقاش عام' });
      setPostSubmitted(true);
      setTimeout(() => { setShowNewPostModal(false); setPostSubmitted(false); setEditingPostId(null); }, 1500);
    } catch {
      setActionError('تعذر تحديث المنشور ولم يتم تغيير النسخة المحفوظة.');
    } finally {
      setActionPending(false);
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (actionPending) return;
    setActionPending(true);
    setActionError(null);
    try {
      await deleteCommunityPost(postId);
      setContextMenuPostId(null);
    } catch {
      setActionError('تعذر حذف المنشور ولم يتم حذفه من الواجهة.');
    } finally {
      setActionPending(false);
    }
  };

  return {
    likedPosts, showNewPostModal, setShowNewPostModal, newPost, setNewPost, postSubmitted, setPostSubmitted, commentDrafts, setCommentDrafts,
    contextMenuPostId, setContextMenuPostId, editingPostId, setEditingPostId, editPostDraft, setEditPostDraft, actionPending, actionError, setActionError,
    handleLike, handleSubmitComment, handleSubmitPost, handleUpdatePost, handleDeletePost,
  };
}

/** The posts a visitor sees: approved ones (or old ones with no status, or their own), pinned first, narrowed to the tag chosen. */
export function visiblePosts<T extends { status?: string; isOwner?: boolean; pinned?: boolean; tag?: string }>(posts: T[], tagFilter: string): T[] {
  const visible = posts.filter(p => !p.status || p.status === 'approved' || p.isOwner);
  const sorted = [...visible].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  return sorted.filter(p => tagFilter === 'الكل' || p.tag === tagFilter);
}
