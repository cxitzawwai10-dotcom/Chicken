import { deriveProcess01State } from './twoStageProcess';
import type { CanonicalProcessStatus, NovelProject } from './types';

export type NovelDashboardActionMode =
  | 'running'
  | 'paused'
  | 'error'
  | 'complete'
  | 'idle';

export interface NovelDashboardChapterRow {
  id: string;
  num: number;
  title: string;
  done: boolean;
  active: boolean;
}

export interface NovelDashboardSummary {
  novelTitle: string;
  status: CanonicalProcessStatus;
  actionMode: NovelDashboardActionMode;
  isRunning: boolean;
  isPaused: boolean;
  canResume: boolean;
  isError: boolean;
  isComplete: boolean;
  isBlueprintReviewReady: boolean;
  blueprintApproved: boolean;
  approvedChaptersCount: number;
  totalChapters: number;
  completedChapters: number;
  progressPercent: number;
  statusLabel: string;
  statusToneClass: string;
  shortStatusMessage: string;
  currentActivity: string;
  chapterProgressText: string;
  chapterRows: NovelDashboardChapterRow[];
}

export function formatActivityText(rawTask?: string | null, status?: string): string {
  const cleaned = (rawTask ?? '').replace(/^Process\s*0?1\s*[:·-]\s*/i, '').trim();
  if (cleaned) {
    if (/^Committed\s+\d+\s+permanent facts/i.test(cleaned)) {
      return 'ဇာတ်လမ်းအချက်အလက်နှင့် ဇာတ်ကောင်မှတ်ဉာဏ်များ သိမ်းဆည်းပြီးစီးပါပြီ။';
    }
    if (/approved by user/i.test(cleaned)) {
      return 'ဝတ္ထုအပြည့်အစုံနှင့် Story Bible ကို အတည်ပြုပြီးစီးပါပြီ။';
    }
    return cleaned;
  }
  if (status === 'RUNNING') return 'သင့်ဝတ္ထုကို ရေးသားဖန်တီးနေပါသည်...';
  if (status === 'PAUSED') return 'ဝတ္ထုဖန်တီးမှု ခေတ္တရပ်တန့်ထားပါသည်။';
  if (status === 'ERROR') return 'အမှားတစ်ခုကြောင့် ဖန်တီးမှု ရပ်တန့်သွားပါသည်။';
  if (status === 'AWAITING_USER_APPROVAL' || status === 'COMPLETED') {
    return 'အခန်းများအားလုံး ရေးသားပြီးစီးပါပြီ။';
  }
  return 'ဝတ္ထုဖန်တီးမှု စတင်ရန် အဆင်သင့်ဖြစ်နေပါသည်။';
}

export function deriveNovelDashboardSummary(project: NovelProject): NovelDashboardSummary {
  const p1 = deriveProcess01State(project);
  const p1Run = p1.executionState;

  const totalChapters = Math.max(project.chapters.length, project.chapter_outline.length);
  const completedChapters = project.chapters.filter((ch) =>
    ch.parts.some((pt) => pt.approval_status !== 'rejected' && pt.novel_text.trim().length > 0)
  ).length;
  const approvedChaptersCount = project.chapters.filter(
    (ch) => ch.approval_status === 'approved' || ch.chapter_lifecycle_status === 'APPROVED'
  ).length;

  const bpStatus = p1.storyBlueprintStatus;
  const isBlueprintUnderReview =
    !p1.blueprintApproved &&
    Boolean(project.story_blueprint || project.story_bible.premise.trim()) &&
    (bpStatus === 'under_review' || bpStatus === 'needs_revision' || bpStatus === 'draft');

  const isRunning = p1Run.status === 'RUNNING';
  const isPaused = p1Run.status === 'PAUSED';
  const canResume = Boolean(
    isPaused || (p1Run.status === 'CANCELLED' && Boolean(p1Run.checkpoint))
  );
  const isError = p1Run.status === 'ERROR';
  const isComplete =
    !isBlueprintUnderReview &&
    completedChapters > 0 &&
    (p1Run.status === 'AWAITING_USER_APPROVAL' ||
      p1Run.status === 'COMPLETED' ||
      p1.isUserApproved ||
      (totalChapters > 0 && completedChapters >= totalChapters));

  const actionMode: NovelDashboardActionMode = isRunning
    ? 'running'
    : isPaused
    ? 'paused'
    : isError
    ? 'error'
    : isComplete
    ? 'complete'
    : 'idle';

  const novelTitle =
    project.project.title?.trim() ||
    project.story_input.title?.trim() ||
    'ခေါင်းစဉ်မတပ်ရသေးသော ဝတ္ထု';

  const progressPercent = isComplete
    ? 100
    : isBlueprintUnderReview && completedChapters === 0
    ? Math.max(35, Math.min(45, p1Run.progress_percent || 40))
    : totalChapters > 0 && completedChapters > 0
    ? Math.min(99, Math.max(p1Run.progress_percent, Math.round((completedChapters / totalChapters) * 100)))
    : Math.max(0, Math.min(100, p1Run.progress_percent));

  const statusLabel = isRunning
    ? 'ဖန်တီးနေသည်'
    : isPaused
    ? 'ခေတ္တရပ်ထား'
    : isError
    ? 'အမှားဖြစ်ပေါ်သည်'
    : isBlueprintUnderReview && completedChapters === 0
    ? 'Blueprint စစ်ဆေးရန်'
    : isComplete
    ? 'ပြီးစီးပါပြီ'
    : p1.blueprintApproved
    ? 'အခန်းရေးသားရန် အသင့်'
    : 'မစတင်ရသေး';

  const statusToneClass = isRunning
    ? 'text-[#E6C775]'
    : isComplete
    ? 'text-[#4ADE80]'
    : isError
    ? 'text-[#FCA5A5]'
    : isPaused || isBlueprintUnderReview
    ? 'text-[#F59E0B]'
    : 'text-[#A1A1AA]';

  const shortStatusMessage = isRunning
    ? 'AI မှ သင့်ဝတ္ထုအခန်းကို ရေးသားဖန်တီးနေပါသည်။ ခေတ္တစောင့်ဆိုင်းပေးပါ။'
    : isPaused
    ? 'ဝတ္ထုဖန်တီးမှုကို ခေတ္တရပ်ထားပါသည်။ အဆင်သင့်ဖြစ်လျှင် ပြန်စနိုင်ပါသည်။'
    : isError
    ? p1Run.error_message || 'ဝတ္ထုဖန်တီးရာတွင် အခက်အခဲရှိခဲ့ပါသည်။ ပြန်လည်ကြိုးစားနိုင်ပါသည်။'
    : isBlueprintUnderReview && completedChapters === 0
    ? 'Story Blueprint နှင့် အခန်းစဉ်ဇယားအားလုံးကို စစ်ဆေးအတည်ပြုပြီးမှ အခန်း(၁) စတင်ရေးသားနိုင်ပါမည်။'
    : isComplete
    ? approvedChaptersCount > 0 && !p1.isUserApproved
      ? 'အတည်ပြုပြီးသော အခန်းများကို Process 02 သို့ တိုက်ရိုက်ပို့ဆောင်နိုင်ပြီး အခန်းအားလုံးပြီးဆုံးပါက ဝတ္ထုတစ်ပုဒ်လုံးကို နောက်ဆုံးအတည်ပြုနိုင်ပါသည်။'
      : 'ဝတ္ထုအပြည့်အစုံ ပြီးစီးပြီဖြစ်၍ စစ်ဆေးဖတ်ရှုနိုင်ပါပြီ။'
    : p1.blueprintApproved
    ? 'Story Blueprint အတည်ပြုပြီးပါပြီ။ တစ်ခန်းချင်းစီ ရေးသားအတည်ပြုနိုင်ပါသည်။'
    : 'ဝတ္ထုဖန်တီးမှု စတင်ရန် Story Input မှတစ်ဆင့် Story Blueprint ကို ဦးစွာဖန်တီးပါ။';

  const currentActivity =
    isBlueprintUnderReview && completedChapters === 0
      ? 'Full Story Blueprint ကို စစ်ဆေးအတည်ပြုရန် အသင့်ဖြစ်နေပါပြီ။'
      : formatActivityText(p1Run.current_task, p1Run.status);

  const chapterProgressText =
    totalChapters > 0
      ? `အခန်း ${String(completedChapters).padStart(2, '0')} / ${String(totalChapters).padStart(2, '0')} ရေးသားပြီး (${approvedChaptersCount} ခန်း အတည်ပြုပြီး)`
      : isRunning
      ? 'Story Blueprint ဖွဲ့စည်းပုံ ပြင်ဆင်နေသည်...'
      : 'အခန်း ၀ ခန်း';

  const rawRows =
    project.chapters.length > 0
      ? project.chapters.map((ch) => ({
          id: ch.chapter_id,
          num: ch.chapter_number,
          title: ch.title,
          done: ch.parts.some(
            (pt) => pt.approval_status !== 'rejected' && pt.novel_text.trim().length > 0
          ),
        }))
      : project.chapter_outline.map((co) => ({
          id: co.chapter_id,
          num: co.chapter_number,
          title: co.title,
          done: false,
        }));

  const chapterRows: NovelDashboardChapterRow[] = rawRows.map((item, idx) => ({
    ...item,
    active: !item.done && isRunning && idx === completedChapters,
  }));

  return {
    novelTitle,
    status: p1Run.status,
    actionMode,
    isRunning,
    isPaused,
    canResume,
    isError,
    isComplete,
    isBlueprintReviewReady: isBlueprintUnderReview && completedChapters === 0,
    blueprintApproved: p1.blueprintApproved,
    approvedChaptersCount,
    totalChapters,
    completedChapters,
    progressPercent,
    statusLabel,
    statusToneClass,
    shortStatusMessage,
    currentActivity,
    chapterProgressText,
    chapterRows,
  };
}
