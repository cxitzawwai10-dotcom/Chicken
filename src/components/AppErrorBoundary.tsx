import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { StudioButton, StudioCard } from './ui/StudioPrimitives';

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected application error.',
    };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught error:', error, info);
  }

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#100906] text-[#F6F1E7] flex items-center justify-center p-4">
        <StudioCard variant="accent" className="max-w-md w-full p-6 space-y-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#1F1215] border border-[#EF4444]/40 flex items-center justify-center text-[#FCA5A5] shrink-0">
              <AlertTriangle className="w-5 h-5" strokeWidth={1.75} />
            </span>
            <div className="space-y-1 min-w-0">
              <h1 className="font-serif text-lg font-semibold text-[#F6F1E7]">
                စတူဒီယို လုပ်ဆောင်မှု ခေတ္တရပ်တန့်သွားပါသည်
              </h1>
              <p className="text-xs text-[#A4A19A] leading-relaxed break-words">
                {this.state.message}
              </p>
            </div>
          </div>
          <div className="flex justify-end">
            <StudioButton
              variant="primary"
              size="md"
              onClick={() => window.location.reload()}
              leftIcon={<RotateCcw className="w-4 h-4" strokeWidth={1.75} />}
            >
              စာမျက်နှာ ပြန်ဖွင့်မည်
            </StudioButton>
          </div>
        </StudioCard>
      </div>
    );
  }
}
