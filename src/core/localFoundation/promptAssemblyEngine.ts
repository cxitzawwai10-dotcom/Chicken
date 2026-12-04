import { formatShotBox1FirstFrame, formatShotBox2LastFrame, formatShotBox3CompleteCinematic } from '../autoPipeline';
import {
  buildCompactFrameStyleClause,
  buildGlobalVisualDirectionPrompt,
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
} from '../visualStyleConfig';
import type {
  AssembledProjectPromptsPackage,
  NovelProject,
  PromptAssemblyVersion,
  PromptTemplate,
  PromptTemplateKind,
  SceneRecord,
  ShotRecord,
} from './types';

function createDefaultTemplates(): Record<PromptTemplateKind, PromptTemplate> {
  const now = new Date().toISOString();
  return {
    box1_first_frame: {
      templateId: 'TPL_BOX1_DEFAULT',
      kind: 'box1_first_frame',
      name: 'Box 1 — Opening Keyframe Prompt',
      version: 1,
      templateBody:
        '{{BASE_FRAME}} | Scene: {{SCENE_TITLE}} ({{LOCATION}}) | Style: {{STYLE_TAG}} | {{COMPACT_STYLE_CLAUSE}} | Characters: {{CHARACTERS}} | Lighting: {{LIGHTING}}',
      updatedAt: now,
      isCustom: false,
    },
    box2_last_frame: {
      templateId: 'TPL_BOX2_DEFAULT',
      kind: 'box2_last_frame',
      name: 'Box 2 — Closing Keyframe Prompt',
      version: 1,
      templateBody:
        '{{BASE_FRAME}} | Closing Composition: {{COMPOSITION}} | Style: {{STYLE_TAG}} | {{COMPACT_STYLE_CLAUSE}} | Continuity: {{CONTINUITY}}',
      updatedAt: now,
      isCustom: false,
    },
    box3_motion_cinematic: {
      templateId: 'TPL_BOX3_DEFAULT',
      kind: 'box3_motion_cinematic',
      name: 'Box 3 — Motion, Dialogue, Camera & Audio Prompt',
      version: 1,
      templateBody:
        '{{CINEMATIC_BOX3}}\n\n[Animation Style Blueprint]: {{ANIMATION_STYLE_LABEL}} — {{MOTION_GUIDANCE}}',
      updatedAt: now,
      isCustom: false,
    },
    story_bible_context: {
      templateId: 'TPL_STORY_BIBLE_DEFAULT',
      kind: 'story_bible_context',
      name: 'Story Bible Local Context Compiler',
      version: 1,
      templateBody:
        'Title: {{TITLE}} | Premise: {{PREMISE}} | Tone: {{TONE}} | Setting: {{SETTING}} | Visual Direction: {{VISUAL_DIRECTION}}',
      updatedAt: now,
      isCustom: false,
    },
    screenplay_scene_cue: {
      templateId: 'TPL_SCENE_CUE_DEFAULT',
      kind: 'screenplay_scene_cue',
      name: 'Screenplay Scene Cue Sheet',
      version: 1,
      templateBody:
        'SCENE {{SCENE_NUMBER}} — {{INT_EXT}} {{LOCATION}} - {{DAY_NIGHT}} | Tone: {{TONE}} | Cast: {{CHARACTERS}} | Action: {{ACTION}}',
      updatedAt: now,
      isCustom: false,
    },
  };
}

function interpolateTemplate(templateBody: string, vars: Record<string, string>): string {
  return templateBody.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_match, key: string) => {
    return vars[key] ?? '';
  });
}

/**
 * Purely deterministic local prompt compiler.
 * Never performs external AI API calls or generative inference.
 */
export class PromptAssemblyEngine {
  private readonly defaultTemplates = createDefaultTemplates();
  private readonly templates = new Map<PromptTemplateKind, PromptTemplate>();
  private readonly versionHistory = new Map<string, PromptAssemblyVersion[]>();
  private readonly maxVersionsPerTarget = 25;
  private versionSeq = 0;

  constructor(initialTemplates?: Partial<Record<PromptTemplateKind, string>>) {
    for (const [kind, tpl] of Object.entries(this.defaultTemplates) as Array<
      [PromptTemplateKind, PromptTemplate]
    >) {
      this.templates.set(kind, { ...tpl });
    }
    if (initialTemplates) {
      for (const [kind, body] of Object.entries(initialTemplates) as Array<
        [PromptTemplateKind, string | undefined]
      >) {
        if (typeof body === 'string' && body.trim().length > 0) {
          this.updateTemplate(kind, body);
        }
      }
    }
  }

  listTemplates(): PromptTemplate[] {
    return Array.from(this.templates.values()).map((t) => ({ ...t }));
  }

  getTemplate(kind: PromptTemplateKind): PromptTemplate {
    return { ...(this.templates.get(kind) ?? this.defaultTemplates[kind]) };
  }

  updateTemplate(kind: PromptTemplateKind, nextTemplateBody: string): PromptTemplate {
    const clean = nextTemplateBody.trim();
    if (!clean) {
      throw new Error(`Prompt template "${kind}" cannot be empty.`);
    }
    const existing = this.getTemplate(kind);
    const updated: PromptTemplate = {
      ...existing,
      version: existing.version + 1,
      templateBody: clean,
      updatedAt: new Date().toISOString(),
      isCustom: true,
    };
    this.templates.set(kind, updated);
    return { ...updated };
  }

  resetTemplate(kind: PromptTemplateKind): PromptTemplate {
    const base = this.defaultTemplates[kind];
    const current = this.getTemplate(kind);
    const reset: PromptTemplate = {
      ...base,
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      isCustom: false,
    };
    this.templates.set(kind, reset);
    return { ...reset };
  }

  assembleStoryBibleContext(project: NovelProject): {
    content: string;
    version: PromptAssemblyVersion;
  } {
    const tpl = this.getTemplate('story_bible_context');
    const styleDirection = buildGlobalVisualDirectionPrompt(project.visualStyleConfig);
    const content = interpolateTemplate(tpl.templateBody, {
      TITLE: project.project.title || 'Untitled Story',
      PREMISE: project.story_bible.premise || project.story_concept.concept_summary || 'Pending premise',
      TONE: project.story_bible.tone || 'Dramatic',
      SETTING: project.story_bible.world_setting || project.world.era_and_geography || 'Story World',
      VISUAL_DIRECTION: styleDirection,
    }).trim();

    const version = this.recordVersion(project.project.project_id, 'story_bible_context', tpl.version, styleDirection, content);
    return { content, version };
  }

  assembleSceneCue(scene: SceneRecord, project?: NovelProject): {
    content: string;
    version: PromptAssemblyVersion;
  } {
    const tpl = this.getTemplate('screenplay_scene_cue');
    const styleSignature = project
      ? buildCompactFrameStyleClause(project.visualStyleConfig)
      : 'standard';
    const content = interpolateTemplate(tpl.templateBody, {
      SCENE_NUMBER: String(scene.scene_number),
      INT_EXT: scene.interior_or_exterior || 'INT',
      LOCATION: scene.location || 'Unspecified Location',
      DAY_NIGHT: scene.day_or_night || 'DAY',
      TONE: scene.emotional_tone || 'Dramatic',
      CHARACTERS: scene.characters.join(', ') || 'Unassigned',
      ACTION: scene.action || scene.scene_description || 'Scene action',
    }).trim();

    const version = this.recordVersion(
      scene.scene_id,
      'screenplay_scene_cue',
      tpl.version,
      styleSignature,
      content
    );
    return { content, version };
  }

  assembleShotThreeBoxes(
    project: NovelProject,
    shot: ShotRecord,
    scene?: SceneRecord
  ): {
    box1FirstFrame: string;
    box2LastFrame: string;
    box3CompleteMotionAndCinematic: string;
    version: PromptAssemblyVersion;
  } {
    const cfg = normalizeVisualStyleConfig(project.visualStyleConfig);
    const eff = resolveEffectiveVisualStyle(cfg);
    const compactStyle = buildCompactFrameStyleClause(cfg);
    const styleTag = `[Visual Style: ${eff.animationTypeLabel} · ${eff.artStyleLabel}]`;

    const tpl1 = this.getTemplate('box1_first_frame');
    const tpl2 = this.getTemplate('box2_last_frame');
    const tpl3 = this.getTemplate('box3_motion_cinematic');

    const baseVars = {
      SCENE_TITLE: scene?.scene_title || 'Scene',
      LOCATION: shot.environment || scene?.location || 'Story Location',
      STYLE_TAG: styleTag,
      COMPACT_STYLE_CLAUSE: compactStyle,
      CHARACTERS: scene?.characters.join(', ') || 'Cast',
      LIGHTING: shot.lighting || 'Naturalistic lighting',
      COMPOSITION: shot.composition || 'Balanced cinematic frame',
      CONTINUITY: shot.continuity_notes || 'Preserve pose, wardrobe, and props across shot boundary',
      ANIMATION_STYLE_LABEL: eff.animationStyleLabel,
      MOTION_GUIDANCE: eff.motionGuidance,
    };

    const rawBox1 = formatShotBox1FirstFrame(shot);
    const rawBox2 = formatShotBox2LastFrame(shot);
    const rawBox3Cinematic = formatShotBox3CompleteCinematic(shot, scene);

    const box1FirstFrame = tpl1.isCustom
      ? interpolateTemplate(tpl1.templateBody, {
          ...baseVars,
          BASE_FRAME: rawBox1 || `Opening keyframe for ${shot.shot_id}`,
        }).trim()
      : rawBox1
      ? rawBox1.includes('[Visual Style:')
        ? rawBox1
        : `${rawBox1} ${styleTag} ${compactStyle}.`
      : interpolateTemplate(tpl1.templateBody, {
          ...baseVars,
          BASE_FRAME: `${shot.shot_type} opening frame of ${shot.character_action || 'scene action'}`,
        }).trim();

    const box2LastFrame = tpl2.isCustom
      ? interpolateTemplate(tpl2.templateBody, {
          ...baseVars,
          BASE_FRAME: rawBox2 || `Closing keyframe for ${shot.shot_id}`,
        }).trim()
      : rawBox2
      ? rawBox2.includes('[Visual Style:')
        ? rawBox2
        : `${rawBox2} ${styleTag} ${compactStyle}.`
      : interpolateTemplate(tpl2.templateBody, {
          ...baseVars,
          BASE_FRAME: `${shot.shot_type} closing frame resolving ${shot.character_action || 'scene action'}`,
        }).trim();

    const box3CompleteMotionAndCinematic = tpl3.isCustom
      ? interpolateTemplate(tpl3.templateBody, {
          ...baseVars,
          CINEMATIC_BOX3: rawBox3Cinematic,
        }).trim()
      : rawBox3Cinematic;

    const combinedVersion = Math.max(tpl1.version, tpl2.version, tpl3.version);
    const version = this.recordVersion(
      shot.shot_id,
      'shot_three_boxes',
      combinedVersion,
      `${eff.animationTypeLabel}|${eff.artStyleLabel}|${eff.animationStyleLabel}`,
      `${box1FirstFrame}\n---\n${box2LastFrame}\n---\n${box3CompleteMotionAndCinematic}`,
      {
        box1FirstFrame,
        box2LastFrame,
        box3CompleteMotionAndCinematic,
      }
    );

    return {
      box1FirstFrame,
      box2LastFrame,
      box3CompleteMotionAndCinematic,
      version,
    };
  }

  assembleProjectPrompts(
    project: NovelProject,
    chapterId?: string | null
  ): AssembledProjectPromptsPackage {
    const targetChapterId =
      chapterId?.trim() ||
      project.process_architecture?.process_02_run?.selected_chapter_id?.trim() ||
      null;
    const scopedScenes = targetChapterId
      ? project.scenes.filter((s) => s.source_chapter_id === targetChapterId)
      : project.scenes;
    const sceneMap = new Map<string, SceneRecord>(
      scopedScenes.map((s) => [s.scene_id, s])
    );
    const scopedShots = targetChapterId
      ? project.shots.filter((sh) => sceneMap.has(sh.scene_id))
      : project.shots;

    const shots = scopedShots.map((shot) => {
      const scene = sceneMap.get(shot.scene_id);
      const assembled = this.assembleShotThreeBoxes(project, shot, scene);
      return {
        shotId: shot.shot_id,
        sceneId: shot.scene_id,
        shotNumber: shot.shot_number,
        box1FirstFrame: assembled.box1FirstFrame,
        box2LastFrame: assembled.box2LastFrame,
        box3CompleteMotionAndCinematic: assembled.box3CompleteMotionAndCinematic,
        versionId: assembled.version.versionId,
      };
    });

    return {
      projectId: project.project.project_id,
      assembledAt: new Date().toISOString(),
      styleSummary: buildGlobalVisualDirectionPrompt(project.visualStyleConfig),
      shotCount: shots.length,
      promptBoxesCount: shots.length * 3,
      shots,
    };
  }

  getVersionHistory(targetId: string): PromptAssemblyVersion[] {
    return (this.versionHistory.get(targetId) ?? []).map((v) => ({
      ...v,
      boxes: v.boxes ? { ...v.boxes } : undefined,
    }));
  }

  private recordVersion(
    targetId: string,
    kind: PromptAssemblyVersion['kind'],
    templateVersion: number,
    styleSignature: string,
    content: string,
    boxes?: PromptAssemblyVersion['boxes']
  ): PromptAssemblyVersion {
    this.versionSeq += 1;
    const entry: PromptAssemblyVersion = {
      versionId: `PVER_${String(this.versionSeq).padStart(5, '0')}`,
      targetId,
      kind,
      templateVersion,
      assembledAt: new Date().toISOString(),
      styleSignature,
      content,
      boxes,
    };
    const list = this.versionHistory.get(targetId) ?? [];
    list.unshift(entry);
    if (list.length > this.maxVersionsPerTarget) {
      list.length = this.maxVersionsPerTarget;
    }
    this.versionHistory.set(targetId, list);
    return entry;
  }
}
