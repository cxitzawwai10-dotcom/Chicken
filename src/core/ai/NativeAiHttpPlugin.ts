import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AiProviderId } from './types';

/**
 * Typed Capacitor plugin contract for Stage 3 native Android OkHttp + Keystore transport.
 *
 * SECURITY INVARIANT:
 * - JavaScript passes `keyId` ONLY across the bridge for outbound AI provider requests.
 * - Raw API secrets NEVER cross into JavaScript, provider payloads, or logs.
 * - Native Kotlin code resolves `keyId` inside Android Keystore and injects the provider's
 *   authentication header natively inside OkHttp before sending over TLS.
 */
export interface NativeAiHttpRequest {
  requestId: string;
  keyId: string;
  ownerUid: string;
  provider: AiProviderId;
  url: string;
  method: 'GET' | 'POST';
  /** Non-secret headers only (e.g. Content-Type, anthropic-version). */
  headers?: Record<string, string>;
  bodyJson?: string;
  responseStartTimeoutMs?: number;
  overallTimeoutMs?: number;
  timeoutMs?: number;
  customBaseUrl?: string | null;
}

export interface NativeAiHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface NativeAiStreamEvent {
  requestId: string;
  type: 'headers' | 'chunk' | 'done' | 'error';
  status?: number;
  headers?: Record<string, string>;
  data?: string;
  message?: string;
  code?: string;
  timedOutPhase?: 'response_start' | 'overall' | null;
}

export interface NativePluginListenerHandle {
  remove: () => Promise<void>;
}

export interface NativeAiHttpCancelRequest {
  requestId: string;
}

export interface NativeAiHttpCancelResponse {
  cancelled: boolean;
}

export interface NativeAiHttpPlugin {
  executeRequest(options: NativeAiHttpRequest): Promise<NativeAiHttpResponse>;
  streamRequest?(options: NativeAiHttpRequest): Promise<NativeAiHttpResponse>;
  cancelRequest(options: NativeAiHttpCancelRequest): Promise<NativeAiHttpCancelResponse>;
  addListener?(
    eventName: 'streamEvent',
    listenerFunc: (event: NativeAiStreamEvent) => void
  ): Promise<NativePluginListenerHandle>;
}

export interface NativeBridgeActiveOwnerState {
  initialized: boolean;
  ownerUid: string | null;
  sessionKind?: 'local';
}

let nativeBridgeActiveOwnerState: NativeBridgeActiveOwnerState = {
  initialized: false,
  ownerUid: null,
};

export function setNativeBridgeActiveOwnerState(state: NativeBridgeActiveOwnerState): void {
  const cleanUid = typeof state.ownerUid === 'string' ? state.ownerUid.trim() || null : null;
  nativeBridgeActiveOwnerState = {
    initialized: Boolean(state.initialized),
    ownerUid: cleanUid,
    ...(cleanUid && state.sessionKind === 'local' ? { sessionKind: 'local' as const } : {}),
  };
}

export function getNativeBridgeActiveOwnerState(): NativeBridgeActiveOwnerState {
  return { ...nativeBridgeActiveOwnerState };
}

export function resetNativeBridgeActiveOwnerStateForTests(): void {
  nativeBridgeActiveOwnerState = {
    initialized: false,
    ownerUid: null,
  };
}

export const NativeAiHttp = registerPlugin<NativeAiHttpPlugin>('NativeAiHttp');

export function isNativeAiHttpAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      typeof Capacitor.isPluginAvailable === 'function' &&
      Capacitor.isPluginAvailable('NativeAiHttp')
    );
  } catch {
    return false;
  }
}
