import type { Stage1Hook, Stage1Idea } from '../../../core/stage1IdeaEngine';
import type { Stage2Outline } from '../../../core/stage2OutlineEngine';
import type { Stage3ChapterBeatsResult } from '../../../core/stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint } from '../../../core/stage4ChapterBlueprintEngine';
import type { Stage5ChapterShots } from '../../../core/stage5ShotPromptEngine';

export type {
  Stage1Hook,
  Stage1Idea,
} from '../../../core/stage1IdeaEngine';
export type {
  Stage2Character,
  Stage2Location,
  Stage2Outline,
  Stage2OutlineWarning,
} from '../../../core/stage2OutlineEngine';
export type {
  Stage3ChapterBeat,
  Stage3ChapterBeatsResult,
} from '../../../core/stage3ChapterBeatsEngine';
export type {
  Stage4ChapterBlueprint,
  Stage4DialogueLine,
  Stage4Scene,
} from '../../../core/stage4ChapterBlueprintEngine';
export type {
  Stage5ChapterShots,
  Stage5Shot,
  Stage5ShotDialogueLine,
} from '../../../core/stage5ShotPromptEngine';

/** Native V2 output only. Chapter-scoped stages accept partial/multi-chapter runs. */
export interface PipelineV2ViewData {
  stage1?: Stage1Idea;
  stage1Hooks?: Stage1Hook[];
  stage2?: Stage2Outline;
  stage3?: Stage3ChapterBeatsResult | Stage3ChapterBeatsResult[];
  stage4?: Stage4ChapterBlueprint | Stage4ChapterBlueprint[];
  stage5?: Stage5ChapterShots | Stage5ChapterShots[];
}
