import assert from 'node:assert/strict';
import test from 'node:test';
import { interpretStoryInputDirect } from './ai/studioAiClient';
import type { DirectAiClientRuntimeOptions } from './ai/DirectAiClient';
import { nativeCreateProject, nativeLoadWorkspaceProjects, nativeSaveProjectPatch } from './storage/nativeStudioService';
import type { HookBankRecord, StorageRepository, WorkspaceStateRecord } from './storage/StorageRepository';
import type { NovelProject, StoryInputForm, StoryInputProfile } from './types';

function createSseResponse(events: unknown[]): Response {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function createLocalRepository(): StorageRepository {
  const projectsByOwner = new Map<string, Map<string, NovelProject>>();
  const workspaceByOwner = new Map<string, WorkspaceStateRecord>();
  const hookBankByOwner = new Map<string, Map<string, HookBankRecord>>();
  const getOwnerHookBank = (ownerUid: string) => {
    let records = hookBankByOwner.get(ownerUid);
    if (!records) {
      records = new Map<string, HookBankRecord>();
      hookBankByOwner.set(ownerUid, records);
    }
    return records;
  };

  return {
    backend: 'sqlite_cipher',
    async listProjects(ownerUid: string) {
      return Array.from(projectsByOwner.get(ownerUid)?.values() ?? []);
    },
    async getProject(ownerUid: string, projectId: string) {
      return projectsByOwner.get(ownerUid)?.get(projectId) ?? null;
    },
    async saveProjectAtomic(ownerUid: string, project: NovelProject) {
      if (!projectsByOwner.has(ownerUid)) projectsByOwner.set(ownerUid, new Map());
      const saved = structuredClone({ ...project, owner_uid: ownerUid });
      projectsByOwner.get(ownerUid)!.set(saved.project.project_id, saved);
      return structuredClone(saved);
    },
    async getWorkspaceState(ownerUid: string) {
      return structuredClone(workspaceByOwner.get(ownerUid) ?? null);
    },
    async saveWorkspaceState(state: WorkspaceStateRecord) {
      workspaceByOwner.set(state.owner_uid, structuredClone(state));
      return structuredClone(state);
    },
    async saveHookBankRecord(ownerUid: string, record: HookBankRecord) {
      if (record.owner_uid !== ownerUid) throw new Error('Hook bank owner mismatch.');
      const records = getOwnerHookBank(ownerUid);
      const existing = records.get(record.hook_id);
      const saved = structuredClone({ ...record, created_at: existing?.created_at ?? record.created_at });
      records.set(saved.hook_id, saved);
      return structuredClone(saved);
    },
    async getHookBankRecord(ownerUid: string, hookId: string) {
      const record = getOwnerHookBank(ownerUid).get(hookId);
      return record ? structuredClone(record) : null;
    },
    async listHookBankRecords(ownerUid: string) {
      return Array.from(getOwnerHookBank(ownerUid).values())
        .map((record) => structuredClone(record))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async deleteHookBankRecord(ownerUid: string, hookId: string) {
      getOwnerHookBank(ownerUid).delete(hookId);
    },
    async getAnimationReferenceLibrary() {
      return null;
    },
  } as unknown as StorageRepository;
}

test('User Input -> Direct AI interpretation -> Local project persistence -> Output reload', async () => {
  const ownerUid = 'local_e2e_owner_001';
  const repository = createLocalRepository();
  const project = await nativeCreateProject(ownerUid, repository, 'မန္တလေး မိုးရိပ်');

  const userInput: StoryInputForm = {
    raw_idea: '၁၉၉၀ ခုနှစ် မန္တလေးမြို့တွင် ပျောက်ဆုံးသွားသော စာတစ်စောင်က မိသားစုလျှို့ဝှက်ချက်ကို ဖော်ထုတ်လာသည်။',
    title: 'မန္တလေး မိုးရိပ်',
    genre: 'Mystery, Drama',
    setting_and_era: 'မန္တလေး၊ ၁၉၉၀ ခုနှစ်',
    theme: 'မိသားစုလျှို့ဝှက်ချက်နှင့် ယုံကြည်မှု',
    main_characters: 'ကိုမင်း၊ မဟေသီ',
    central_conflict: 'ပျောက်ဆုံးစာတစ်စောင်၏ အမှန်တရားကို ရှာဖွေခြင်း',
    tone_and_pov: 'လျှို့ဝှက်ဆန်းကြယ်ပြီး စိတ်ခံစားမှုပါဝင်သော တတိယပုဂ္ဂိုလ်',
    target_audience: 'လူကြီးစာဖတ်သူ',
    language: 'Myanmar',
    planned_ending: 'မိသားစုအမှန်တရားကို ဖော်ထုတ်ပြီး ပြန်လည်သင့်မြတ်ခြင်း',
    target_chapters: 4,
  };

  const aiProfile: Omit<StoryInputProfile, 'validated_at'> = {
    extracted_title: userInput.title,
    extracted_genres: ['Mystery', 'Drama'],
    extracted_setting: userInput.setting_and_era,
    extracted_themes: [userInput.theme],
    extracted_characters: ['ကိုမင်း', 'မဟေသီ'],
    extracted_conflict: userInput.central_conflict,
    extracted_ending: userInput.planned_ending,
    user_defined_facts: [userInput.raw_idea, userInput.setting_and_era],
    ai_suggestions: ['စာဟောင်းတစ်စောင်ကို အဓိကသဲလွန်စအဖြစ် အသုံးပြုနိုင်သည်။'],
    contradictions_detected: [],
    initial_story_concept: 'မန္တလေးမြို့၏ မိုးရိပ်အောက်တွင် မိသားစုလျှို့ဝှက်ချက်တစ်ခု ပေါ်ထွက်လာသည်။',
    missing_information_report: [],
  };

  let capturedRequestBody: Record<string, unknown> | null = null;
  const runtime: DirectAiClientRuntimeOptions = {
    transportMode: 'direct_fetch',
    ephemeralApiKey: 'test-only-provider-key',
    fetchImpl: async (_input, init) => {
      capturedRequestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return createSseResponse([
        {
          choices: [{
            delta: { content: JSON.stringify(aiProfile) },
            finish_reason: null,
          }],
        },
        {
          choices: [{ delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 120, completion_tokens: 80, total_tokens: 200 },
        },
      ]);
    },
  };

  const interpreted = await interpretStoryInputDirect(
    userInput,
    {
      keyId: 'local-e2e-key',
      ownerUid,
      providerId: 'OpenAI',
      modelId: 'gpt-6.2-sol',
    },
    undefined,
    runtime
  );

  assert.ok(capturedRequestBody, 'the Direct AI provider request should execute');
  const serializedPrompt = JSON.stringify(capturedRequestBody);
  assert.ok(serializedPrompt.includes(userInput.raw_idea), 'the original user input must reach AI processing');
  assert.equal(interpreted.extracted_title, userInput.title);
  assert.equal(interpreted.user_defined_facts[0], userInput.raw_idea);
  assert.ok(interpreted.validated_at, 'AI output should be stamped as validated');

  await nativeSaveProjectPatch(
    ownerUid,
    project.project.project_id,
    { story_input: userInput, input_profile: interpreted },
    repository
  );

  const reloaded = await nativeLoadWorkspaceProjects(ownerUid, repository);
  const persisted = reloaded.projects.find((item) => item.project.project_id === project.project.project_id);
  assert.ok(persisted, 'the locally persisted project should reload');
  assert.deepEqual(persisted.story_input, userInput);
  assert.deepEqual(persisted.input_profile, interpreted);
  assert.equal(reloaded.active_project_id, project.project.project_id);
});
