import { areAllChaptersApproved } from './studioEngine';
import { deriveProcess02State } from './twoStageProcess';
import type { NovelProject } from './types';
import type { NovelWorkspaceStageId } from './novelWorkspace';
import type { ProductionWorkspaceStageId } from './productionWorkspace';

export type GuidanceTargetSection =
  | NovelWorkspaceStageId
  | ProductionWorkspaceStageId
  | 'dashboard';

export interface StageGuidanceSummary {
  stepIndex: number;
  totalSteps: number;
  whereAmI: string;
  whatYouCanDo: string;
  recommendedActionLabel: string;
  whatHappensNext: string;
  afterThatLabel: string;
  recommendedTarget: GuidanceTargetSection;
  isLocked: boolean;
  lockReason: string | null;
}

export interface HomeQuickActionSummary {
  activeTitle: string;
  hasActiveProgress: boolean;
  processSummary: string;
  continueButtonLabel: string;
  continueOutcomeHint: string;
  continueTarget: GuidanceTargetSection;
}

export function deriveHomeQuickActionSummary(
  project: NovelProject
): HomeQuickActionSummary {
  const activeTitle = project.project.title || 'Untitled Novel';
  const p2 = deriveProcess02State(project);
  const allChaptersApproved = areAllChaptersApproved(project);
  const completeNovelApproved =
    allChaptersApproved &&
    project.complete_novel_review.approval_status === 'approved';
  const hasWrittenParts = project.chapters.some((c) => c.parts.length > 0);
  const hasArchitecture = Boolean(project.story_bible.premise.trim());
  const hasInput = Boolean(
    project.story_input.raw_idea.trim() ||
      project.novel_ideas.length > 0 ||
      project.story_concept.concept_summary.trim()
  );

  if (p2.finalOutputReady) {
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: 'Process 02 · Final Output Ready',
      continueButtonLabel: 'Open Final Flow Output',
      continueOutcomeHint:
        'Opens Export & Prompt Copy view with all 3-Box shot prompts ready for Google Flow AI.',
      continueTarget: 'export',
    };
  }

  if (p2.entryGateUnlocked || p2.scenesTotal > 0 || p2.shotsTotal > 0) {
    if (p2.shotsTotal > 0 && p2.shotsApproved < p2.shotsTotal) {
      return {
        activeTitle,
        hasActiveProgress: true,
        processSummary: `Process 02 · ${p2.shotsApproved}/${p2.shotsTotal} Shots Approved`,
        continueButtonLabel: 'Review Production Shots',
        continueOutcomeHint:
          'Opens Shot & AI Studio to inspect Box 1–3 prompts and approve remaining shots.',
        continueTarget: 'shots',
      };
    }
    if (p2.scenesTotal > 0 && p2.scenesApproved < p2.scenesTotal) {
      return {
        activeTitle,
        hasActiveProgress: true,
        processSummary: `Process 02 · ${p2.scenesApproved}/${p2.scenesTotal} Scenes Approved`,
        continueButtonLabel: 'Review Production Scenes',
        continueOutcomeHint:
          'Opens Scene Studio to confirm locations and approve scenes before generating shots.',
        continueTarget: 'scenes',
      };
    }
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: 'Process 02 · Cinematic Production',
      continueButtonLabel: 'Open Production Studio',
      continueOutcomeHint:
        'Opens Process 02 to convert your approved novel into Screenplay, Scenes, and Flow AI Shots.',
      continueTarget: 'cinematic_dashboard',
    };
  }

  if (completeNovelApproved) {
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: 'Process 01 Complete · Ready for Process 02',
      continueButtonLabel: 'Start Production Studio',
      continueOutcomeHint:
        'Locks your approved novel snapshot and launches Process 02 cinematic conversion.',
      continueTarget: 'cinematic_dashboard',
    };
  }

  if (allChaptersApproved && project.chapters.length > 0) {
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: 'Process 01 · Chapters Approved (Process 02 Ready · Final Review Available)',
      continueButtonLabel: 'Open Production or Final Novel Review',
      continueOutcomeHint:
        'Each approved chapter is eligible for Process 02 immediately, and Full Novel Review is ready for final novel sign-off.',
      continueTarget: 'cinematic_dashboard',
    };
  }

  if (hasWrittenParts) {
    const approvedCount = project.chapters.filter((c) => c.approval_status === 'approved').length;
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: `Process 01 · Writing (${approvedCount}/${project.chapters.length} Chapters Approved)`,
      continueButtonLabel: 'Continue Novel Writing',
      continueOutcomeHint:
        'Opens Manuscript Studio to review/approve completed chapters or continue writing the next chapter.',
      continueTarget: 'novel',
    };
  }

  if (project.workflow.architecture_approved && project.workflow.outline_approved) {
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: 'Process 01 · Story Blueprint Approved',
      continueButtonLabel: 'Start Writing Chapter 1',
      continueOutcomeHint:
        'Opens Manuscript Studio to generate and approve Chapter 1.',
      continueTarget: 'novel',
    };
  }

  if (hasArchitecture) {
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: 'Process 01 · Story Blueprint Review',
      continueButtonLabel: 'Review Story Architect',
      continueOutcomeHint:
        'Opens Story Bible & Chapter Outline so you can review and approve the Blueprint before writing Chapter 1.',
      continueTarget: 'architect',
    };
  }

  if (hasInput) {
    return {
      activeTitle,
      hasActiveProgress: true,
      processSummary: 'Process 01 · Draft Story Idea Saved',
      continueButtonLabel: 'Resume Story Input',
      continueOutcomeHint:
        'Opens Story Input where you can generate your Story Blueprint or launch Process 01.',
      continueTarget: 'new_story',
    };
  }

  return {
    activeTitle,
    hasActiveProgress: false,
    processSummary: 'No completed steps yet · Start with Story Input',
    continueButtonLabel: 'Open Active Workspace',
    continueOutcomeHint:
      'Opens the Novel Workspace to start with a story idea or load a sample story.',
    continueTarget: 'novel_dashboard',
  };
}

export function deriveNovelStageGuide(
  project: NovelProject,
  activeStage: NovelWorkspaceStageId
): StageGuidanceSummary {
  const hasInput = Boolean(
    project.story_input.raw_idea.trim() ||
      project.story_concept.concept_summary.trim() ||
      project.novel_ideas.length > 0
  );
  const hasArchitecture = Boolean(project.story_bible.premise.trim());
  const blueprintApproved = Boolean(
    project.story_blueprint?.status === 'approved' ||
      (project.workflow.architecture_approved && project.workflow.outline_approved)
  );
  const hasWrittenParts = project.chapters.some((c) => c.parts.length > 0);
  const approvedChaptersCount = project.chapters.filter(
    (c) => c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED'
  ).length;
  const allChaptersHaveProse =
    project.chapters.length > 0 &&
    project.chapters.every((c) =>
      c.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
    );
  const completeNovelApproved =
    allChaptersHaveProse &&
    project.complete_novel_review.approval_status === 'approved';

  const stepIndexMap: Record<NovelWorkspaceStageId, number> = {
    novel_dashboard: 1,
    new_story: 2,
    architect: 3,
    bible: 4,
    novel: 5,
  };

  let recommendedTarget: GuidanceTargetSection = 'new_story';
  let recommendedActionLabel = 'Enter Story Idea & Build Blueprint';
  let whatHappensNext =
    'Generates the Full Story Blueprint (Story Bible, Characters, World, Plot Threads, and Chapter Outlines) for review.';
  let afterThatLabel = 'Approve the Blueprint, then write and approve chapters individually to unlock Process 02 per chapter.';

  if (completeNovelApproved) {
    recommendedTarget = 'cinematic_dashboard';
    recommendedActionLabel = 'Select an Approved Chapter for Process 02';
    whatHappensNext =
      'Opens Process 02 Chapter Selection to convert any approved chapter into Screenplay, Scenes, and 3-Box Shots.';
    afterThatLabel = 'Generate and export the selected chapter Flow AI package.';
  } else if (approvedChaptersCount > 0 && !allChaptersHaveProse) {
    recommendedTarget = 'cinematic_dashboard';
    recommendedActionLabel = 'Open Process 02 for Approved Chapter or Continue Writing';
    whatHappensNext =
      `${approvedChaptersCount} chapter(s) approved — Process 02 is already unlocked for them while you continue writing remaining chapters.`;
    afterThatLabel = 'Complete remaining chapters and grant final Complete Novel Approval when ready.';
  } else if (allChaptersHaveProse && project.chapters.length > 0) {
    recommendedTarget = 'novel';
    recommendedActionLabel = 'Review Chapters & Approve Complete Novel';
    whatHappensNext =
      'Approved chapters can already enter Process 02; Complete Novel Approval finalizes the full assembled manuscript.';
    afterThatLabel = 'Select any approved chapter for Process 02 cinematic generation.';
  } else if (blueprintApproved || hasWrittenParts) {
    recommendedTarget = 'novel';
    recommendedActionLabel = hasWrittenParts
      ? 'Continue Chapter-by-Chapter Writing'
      : 'Open Manuscript Studio to Write Chapter 1';
    whatHappensNext =
      'Generates one chapter at a time using Continuity Memory; approving a chapter unlocks Process 02 for that chapter immediately.';
    afterThatLabel = 'Proceed to Process 02 with any approved chapter or continue to the next chapter.';
  } else if (hasArchitecture) {
    recommendedTarget = 'architect';
    recommendedActionLabel = 'Review & Approve Story Blueprint';
    whatHappensNext =
      'Locks your approved Story Blueprint as the single source of truth and unlocks Chapter 1 generation.';
    afterThatLabel = 'Write and approve Chapter 1 to unlock Process 02 for Chapter 1.';
  } else if (hasInput) {
    recommendedTarget = 'new_story';
    recommendedActionLabel = 'Generate Full Story Blueprint';
    whatHappensNext =
      'Creates your Story Bible, Characters, World, Locations, and full Chapter Outlines for manual review.';
    afterThatLabel = 'Approve the Blueprint, then generate Chapter 1.';
  }

  switch (activeStage) {
    case 'novel_dashboard':
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 1 of 5 · Novel Overview',
        whatYouCanDo:
          'Review Blueprint readiness, generate chapters one by one, and send approved chapters directly to Process 02.',
        recommendedActionLabel,
        whatHappensNext,
        afterThatLabel,
        recommendedTarget,
        isLocked: false,
        lockReason: null,
      };
    case 'new_story':
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 2 of 5 · Story Input & Visual Style',
        whatYouCanDo:
          'Provide your story idea, then generate the Full Story Blueprint before chapter writing begins.',
        recommendedActionLabel: allChaptersHaveProse
          ? 'Open Complete Novel Review'
          : blueprintApproved
          ? 'Open Manuscript Studio'
          : 'Generate Story Blueprint',
        whatHappensNext: allChaptersHaveProse
          ? 'Opens the assembled chapters for final review or chapter-level Process 02 launch.'
          : 'Creates your Story Bible, Characters, World, and Chapter Outlines for manual approval.',
        afterThatLabel: 'Approve Blueprint, write/approve chapters one by one, and unlock Process 02 per approved chapter.',
        recommendedTarget: allChaptersHaveProse || blueprintApproved ? 'novel' : 'new_story',
        isLocked: false,
        lockReason: null,
      };
    case 'architect':
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 3 of 5 · Story Architect Blueprint',
        whatYouCanDo:
          'Inspect, refine, and manually approve the Story Bible, Characters, World rules, Timeline, and Chapter Outline.',
        recommendedActionLabel: allChaptersHaveProse
          ? 'Open Complete Novel Review'
          : blueprintApproved
          ? 'Open Manuscript Studio'
          : hasArchitecture
          ? 'Review & Approve Story Blueprint'
          : 'Create Story in Story Input',
        whatHappensNext: allChaptersHaveProse
          ? 'Opens the manuscript for chapter-level Process 02 or final Complete Novel Approval.'
          : blueprintApproved
          ? 'Blueprint is approved — generate Chapter 1 and approve each chapter before moving forward.'
          : hasArchitecture
          ? 'Approve the Story Blueprint to lock canon facts and unlock Chapter 1 generation.'
          : 'Returns to Story Input to generate your Story Blueprint.',
        afterThatLabel: 'Approving any individual chapter unlocks Process 02 for that chapter immediately.',
        recommendedTarget: blueprintApproved ? 'novel' : hasArchitecture ? 'architect' : 'new_story',
        isLocked: !hasArchitecture,
        lockReason: !hasArchitecture
          ? 'No Story Blueprint yet. Generate your Story Blueprint from Story Input first.'
          : null,
      };
    case 'bible':
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 4 of 5 · Story Bible & Continuity Memory',
        whatYouCanDo:
          'View or refine Characters (including appearance & clothing), Locations, Props, and Permanent Facts.',
        recommendedActionLabel: 'Open Manuscript Studio',
        whatHappensNext:
          'Approved Blueprint and Continuity Memory guide each chapter without overwriting approved canon.',
        afterThatLabel: 'Approve completed chapters to commit memory and unlock Process 02.',
        recommendedTarget: 'novel',
        isLocked: false,
        lockReason: null,
      };
    case 'novel': {
      const writingUnlocked = hasArchitecture || hasWrittenParts || hasInput;
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 5 of 5 · Chapter Review & Final Novel Assembly',
        whatYouCanDo: completeNovelApproved
          ? 'Your complete novel is approved. Open Process 02 to convert any chapter into Screenplay and Shots.'
          : approvedChaptersCount > 0
          ? `${approvedChaptersCount} chapter(s) approved and eligible for Process 02. Continue remaining chapters or grant final Complete Novel Approval once all chapters finish.`
          : 'Generate and approve each chapter part by part. Each approved chapter unlocks Process 02 independently.',
        recommendedActionLabel: completeNovelApproved || approvedChaptersCount > 0
          ? 'Select an Approved Chapter for Process 02'
          : allChaptersHaveProse
          ? 'Approve Complete Novel'
          : 'Generate or Review Chapters',
        whatHappensNext: completeNovelApproved
          ? 'Opens Process 02 where you pick any approved chapter to generate Screenplay, Scenes, and Shots.'
          : approvedChaptersCount > 0
          ? 'Opens Process 02 for your approved chapter(s) while keeping unapproved chapters protected.'
          : 'Generates and validates chapters incrementally using approved Continuity Memory.',
        afterThatLabel: 'Complete Novel Approval remains available as final assembled sign-off after all chapters are approved.',
        recommendedTarget:
          completeNovelApproved || approvedChaptersCount > 0 ? 'cinematic_dashboard' : 'novel',
        isLocked: !writingUnlocked,
        lockReason: !writingUnlocked
          ? 'Enter your story idea in Story Input first.'
          : null,
      };
    }
  }
}

export function deriveProductionStageGuide(
  project: NovelProject,
  activeStage: ProductionWorkspaceStageId
): StageGuidanceSummary {
  const p2 = deriveProcess02State(project);
  const stepIndexMap: Record<ProductionWorkspaceStageId, number> = {
    cinematic_dashboard: 1,
    screenplay: 2,
    scenes: 3,
    shots: 4,
    export: 5,
  };

  let recommendedTarget: GuidanceTargetSection = 'cinematic_dashboard';
  let recommendedActionLabel = 'Select an Approved Chapter & Generate Final Output';
  let whatHappensNext =
    'Generates Screenplay, Scene Breakdown, and 3-Box Shot Prompts exclusively for your selected approved chapter.';
  let afterThatLabel = 'View and export your selected chapter Final Output independently of other chapters.';

  if (!p2.entryGateUnlocked && p2.scenesTotal === 0) {
    recommendedTarget = 'novel';
    recommendedActionLabel = 'Approve a Chapter in Novel Studio';
    whatHappensNext =
      'Opens Novel Studio where approving any individual chapter immediately unlocks Process 02 for that chapter.';
    afterThatLabel = 'Return here to select your approved chapter for Final Output generation.';
  } else if (p2.finalOutputReady) {
    recommendedTarget = 'export';
    recommendedActionLabel = 'Open Final Flow AI Output';
    whatHappensNext =
      'Displays the Start Frame, End Frame, and Motion prompts for your selected chapter.';
    afterThatLabel = 'Copy Box 1–3 prompts into Google Flow AI or select another approved chapter.';
  } else if (p2.shotsTotal > 0) {
    recommendedTarget = 'export';
    recommendedActionLabel = 'View Selected Chapter Shots & Final Output';
    whatHappensNext =
      'Inspect Box 1 (Start Frame), Box 2 (End Frame), and Box 3 (Motion) prompts for the selected chapter.';
    afterThatLabel = 'Export or copy the selected chapter package into Google Flow AI.';
  } else if (p2.scenesTotal > 0) {
    recommendedTarget = 'shots';
    recommendedActionLabel = 'Generate Shots for Selected Chapter Scenes';
    whatHappensNext =
      'Breaks the selected chapter scenes into individual shots with 3 Flow AI prompt boxes.';
    afterThatLabel = 'Inspect and export the selected chapter Final Output.';
  } else if (p2.entryGateUnlocked) {
    recommendedTarget = 'cinematic_dashboard';
    recommendedActionLabel = 'Select an Approved Chapter & Generate Final Output';
    whatHappensNext =
      'Runs Stages 7–16 exclusively for your selected approved chapter without affecting other chapters.';
    afterThatLabel = 'Final Output displays automatically upon completion for that chapter.';
  }

  switch (activeStage) {
    case 'cinematic_dashboard':
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 1 of 5 · Select Approved Chapter & Generate Final Output',
        whatYouCanDo:
          'Select any individually approved chapter (or imported manuscript) and launch Process 02 to generate its Screenplay, Scenes, Shots, and Final Output.',
        recommendedActionLabel,
        whatHappensNext,
        afterThatLabel,
        recommendedTarget,
        isLocked: !p2.entryGateUnlocked && p2.scenesTotal === 0,
        lockReason:
          !p2.entryGateUnlocked && p2.scenesTotal === 0
            ? 'Approve at least one individual chapter in Process 01 (or import an approved manuscript) to unlock Chapter Selection.'
            : null,
      };
    case 'screenplay': {
      const screenplayLocked = !p2.entryGateUnlocked && p2.scenesTotal === 0;
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 2 of 5 · Chapter Screenplay Conversion',
        whatYouCanDo:
          'Select an individually approved chapter and convert it into cinematic screenplay scenes without affecting other chapters.',
        recommendedActionLabel: screenplayLocked
          ? 'Approve a Chapter in Novel Studio'
          : p2.scenesTotal > 0
          ? 'Continue to Scene Studio'
          : 'Convert Selected Chapter to Screenplay',
        whatHappensNext: screenplayLocked
          ? 'Opens Novel Studio so you can approve at least one chapter and unlock Process 02.'
          : p2.scenesTotal > 0
          ? 'Moves to Scene Studio for the selected chapter.'
          : 'Creates screenplay scenes for the selected approved chapter.',
        afterThatLabel: screenplayLocked
          ? 'Return here once at least one chapter is approved.'
          : 'Proceed directly to Scenes, Shots, and Final Output for this chapter.',
        recommendedTarget: screenplayLocked
          ? 'novel'
          : p2.scenesTotal > 0
          ? 'scenes'
          : 'screenplay',
        isLocked: screenplayLocked,
        lockReason: screenplayLocked
          ? 'Approve at least one chapter first before converting into screenplay.'
          : null,
      };
    }
    case 'scenes': {
      const scenesLocked = p2.scenesTotal === 0 && !p2.entryGateUnlocked;
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 3 of 5 · Selected Chapter Scene Studio',
        whatYouCanDo:
          'Inspect or refine scene order, INT/EXT locations, and characters for the selected chapter.',
        recommendedActionLabel: scenesLocked
          ? 'Approve a Chapter in Novel Studio'
          : p2.scenesTotal === 0
          ? 'Select Chapter in Production Overview'
          : 'Open Shot & AI Studio',
        whatHappensNext: scenesLocked
          ? 'Opens Novel Studio where approving a chapter unlocks Process 02.'
          : p2.scenesTotal === 0
          ? 'Select an approved chapter to generate screenplay scenes.'
          : 'Opens Shot Studio for the selected chapter scenes.',
        afterThatLabel: scenesLocked
          ? 'Return here once a chapter is approved.'
          : 'Generate or view 3-Box prompts for your selected chapter.',
        recommendedTarget: scenesLocked
          ? 'novel'
          : p2.scenesTotal === 0
          ? 'cinematic_dashboard'
          : 'shots',
        isLocked: scenesLocked,
        lockReason: scenesLocked
          ? 'Approve at least one chapter first to unlock Process 02.'
          : null,
      };
    }
    case 'shots':
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 4 of 5 · Shot & AI Prompt Studio',
        whatYouCanDo:
          'Inspect each shot’s 3 Google Flow AI prompt boxes (Start Frame, End Frame, Motion) for the selected chapter.',
        recommendedActionLabel:
          p2.finalOutputReady
            ? 'Open Final Flow AI Output'
            : p2.shotsTotal === 0
            ? 'Generate Shots for Selected Scene'
            : 'Open Final Output',
        whatHappensNext:
          p2.finalOutputReady
            ? 'Opens the copy-and-export package for the selected chapter.'
            : 'Prepares Start/End frame and Motion prompts for Final Output.',
        afterThatLabel: 'Export JSON, TXT, or copy individual shot boxes to Flow AI.',
        recommendedTarget: p2.finalOutputReady ? 'export' : 'shots',
        isLocked: p2.scenesTotal === 0 && p2.shotsTotal === 0,
        lockReason:
          p2.scenesTotal === 0 && p2.shotsTotal === 0
            ? 'Select a chapter and generate its scenes first.'
            : null,
      };
    case 'export':
      return {
        stepIndex: stepIndexMap[activeStage],
        totalSteps: 5,
        whereAmI: 'Step 5 of 5 · Selected Chapter Final Flow AI Output',
        whatYouCanDo:
          p2.finalOutputReady
            ? 'Copy Box 1 (First Frame), Box 2 (Last Frame), and Box 3 (Motion) prompts into Google Flow AI, or export your selected chapter package.'
            : 'Final Output unlocks as soon as the selected chapter completes Process 02 generation.',
        recommendedActionLabel: p2.finalOutputReady
          ? 'Copy Shot Prompts or Export Chapter Package'
          : 'Select Chapter & Generate Final Output',
        whatHappensNext: p2.finalOutputReady
          ? 'Saves selected-chapter production exports locally or copies prompts directly to your clipboard.'
          : 'Returns to Chapter Selection to generate Final Output for one chapter.',
        afterThatLabel: p2.finalOutputReady
          ? 'Render shots in Google Flow AI using the selected chapter package.'
          : 'Select one chapter and generate Final Output.',
        recommendedTarget: p2.finalOutputReady ? 'export' : 'cinematic_dashboard',
        isLocked: !p2.finalOutputReady,
        lockReason: !p2.finalOutputReady
          ? 'Select one chapter and generate its Final Output first.'
          : null,
      };
  }
}
