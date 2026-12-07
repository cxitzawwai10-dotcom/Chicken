import type {
  ApprovedNovelSnapshot,
  NovelProject,
  SceneRecord,
  ShotRecord,
} from './types_reexports';

/**
 * Local-First Processing Phase marker.
 * Cloud AI integrations remain strictly inactive until a later implementation phase.
 */
export const CLOUD_AI_PHASE_STATUS = 'INACTIVE_LOCAL_ONLY' as const;

export class CloudIntegrationDeferredError extends Error {
  readonly code = 'CLOUD_INTEGRATION_INACTIVE';
  readonly phaseStatus = CLOUD_AI_PHASE_STATUS;

  constructor(operationName: string) {
    super(
      `Cloud AI operation "${operationName}" is inactive in the Local Processing Foundation phase (${CLOUD_AI_PHASE_STATUS}).`
    );
    this.name = 'CloudIntegrationDeferredError';
  }
}

export interface CloudRequestPayload {
  requestId: string;
  providerId: string;
  operation: string;
  input: Record<string, unknown>;
  timeoutMs?: number;
}

export interface CloudResponseEnvelope<T = unknown> {
  requestId: string;
  ok: boolean;
  data?: T;
  errorMessage?: string;
  latencyMs: number;
}

/**
 * Compatibility interface for future external AI task execution (text, image, video, audio).
 */
export interface AITaskProvider {
  readonly providerId: string;
  readonly isConfigured: boolean;
  generateText(prompt: string, options?: Record<string, unknown>): Promise<string>;
  generateImagePromptPack(scene: SceneRecord, shot: ShotRecord): Promise<string[]>;
}

/**
 * Compatibility interface for future external HTTP/API transport.
 */
export interface ExternalAPICommunicator {
  readonly endpointBaseUrl: string | null;
  send<T>(payload: CloudRequestPayload, signal?: AbortSignal): Promise<CloudResponseEnvelope<T>>;
}

/**
 * Compatibility interface for bounded asynchronous cloud request scheduling.
 */
export interface CloudRequestQueue {
  readonly pendingCount: number;
  enqueue<T>(
    request: CloudRequestPayload,
    executor: () => Promise<CloudResponseEnvelope<T>>
  ): Promise<CloudResponseEnvelope<T>>;
  clear(): void;
}

/**
 * Compatibility interface for validating untrusted cloud responses against local continuity schemas.
 */
export interface ResponseValidator {
  validate<T>(response: CloudResponseEnvelope<T>, expectedKeys: string[]): {
    valid: boolean;
    reasons: string[];
  };
}

/**
 * Compatibility interface for backoff & retry strategies when cloud APIs are later enabled.
 */
export interface RetryManager {
  readonly maxAttempts: number;
  executeWithRetry<T>(
    operation: (attempt: number) => Promise<T>,
    shouldRetry?: (err: unknown) => boolean
  ): Promise<T>;
}

/**
 * Unified future Cloud AI Gateway contract injected optionally into LocalProcessingEngine.
 */
export interface CloudAIGateway {
  readonly status: 'INACTIVE_LOCAL_ONLY' | 'READY';
  readonly taskProvider: AITaskProvider;
  readonly communicator: ExternalAPICommunicator;
  readonly requestQueue: CloudRequestQueue;
  readonly responseValidator: ResponseValidator;
  readonly retryManager: RetryManager;
  dispatchNovelGeneration(project: NovelProject): Promise<never>;
  dispatchCinematicSynthesis(snapshot: ApprovedNovelSnapshot): Promise<never>;
}

export class InactiveAITaskProvider implements AITaskProvider {
  readonly providerId = 'inactive_local_only';
  readonly isConfigured = false;

  async generateText(): Promise<string> {
    throw new CloudIntegrationDeferredError('AITaskProvider.generateText');
  }

  async generateImagePromptPack(): Promise<string[]> {
    throw new CloudIntegrationDeferredError('AITaskProvider.generateImagePromptPack');
  }
}

export class InactiveExternalAPICommunicator implements ExternalAPICommunicator {
  readonly endpointBaseUrl = null;

  async send<T>(payload: CloudRequestPayload): Promise<CloudResponseEnvelope<T>> {
    throw new CloudIntegrationDeferredError(`ExternalAPICommunicator.send(${payload.operation})`);
  }
}

export class InactiveCloudRequestQueue implements CloudRequestQueue {
  readonly pendingCount = 0;

  async enqueue<T>(request: CloudRequestPayload): Promise<CloudResponseEnvelope<T>> {
    throw new CloudIntegrationDeferredError(`CloudRequestQueue.enqueue(${request.operation})`);
  }

  clear(): void {
    // No-op in local-only mode
  }
}

export class DefaultLocalResponseValidator implements ResponseValidator {
  validate<T>(
    response: CloudResponseEnvelope<T>,
    expectedKeys: string[]
  ): { valid: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (!response || !response.ok) {
      reasons.push(response?.errorMessage || 'Cloud response envelope marked unsuccessful.');
    }
    if (response?.data && typeof response.data === 'object') {
      const record = response.data as Record<string, unknown>;
      for (const key of expectedKeys) {
        if (!(key in record)) {
          reasons.push(`Missing expected response field "${key}".`);
        }
      }
    } else if (expectedKeys.length > 0) {
      reasons.push('Cloud response data payload is empty.');
    }
    return { valid: reasons.length === 0, reasons };
  }
}

export class NoOpRetryManager implements RetryManager {
  readonly maxAttempts = 0;

  async executeWithRetry<T>(): Promise<T> {
    throw new CloudIntegrationDeferredError('RetryManager.executeWithRetry');
  }
}

export class InactiveCloudAIGateway implements CloudAIGateway {
  readonly status = CLOUD_AI_PHASE_STATUS;
  readonly taskProvider: AITaskProvider = new InactiveAITaskProvider();
  readonly communicator: ExternalAPICommunicator = new InactiveExternalAPICommunicator();
  readonly requestQueue: CloudRequestQueue = new InactiveCloudRequestQueue();
  readonly responseValidator: ResponseValidator = new DefaultLocalResponseValidator();
  readonly retryManager: RetryManager = new NoOpRetryManager();

  async dispatchNovelGeneration(): Promise<never> {
    throw new CloudIntegrationDeferredError('CloudAIGateway.dispatchNovelGeneration');
  }

  async dispatchCinematicSynthesis(): Promise<never> {
    throw new CloudIntegrationDeferredError('CloudAIGateway.dispatchCinematicSynthesis');
  }
}
