import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
  isQuota: boolean;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', isQuota: false };
  }

  static getDerivedStateFromError(error: Error): State {
    const raw = error?.message || 'Unexpected error';
    const isQuota = raw.toLowerCase().includes('quota exceeded');
    let friendly = raw;
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error) {
        friendly = `${parsed.operationType?.toUpperCase() || 'SYNC'} (${parsed.path || 'firestore'}): ${parsed.error}`;
      }
    } catch {
      // plain error string
    }
    return { hasError: true, message: friendly, isQuota };
  }

  componentDidCatch(error: Error) {
    console.error('Heckmeck Studio boundary caught:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#F6F6F4] dark:bg-[#0D0F12] p-6">
        <div className="w-full max-w-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] rounded-lg p-6">
          <div className="flex items-center gap-2.5 text-red-600 dark:text-red-400 mb-3">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <h1 className="text-sm font-semibold">Workspace Sync Interrupted</h1>
          </div>
          <p className="text-sm text-[#5B6370] dark:text-[#8E98A8] leading-relaxed mb-4">
            {this.state.isQuota
              ? 'The Firebase free-tier daily quota was reached. Quotas reset at midnight Pacific time.'
              : this.state.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#14171C] text-white dark:bg-[#ECEFF4] dark:text-[#0D0F12] rounded-md hover:opacity-90 transition-opacity cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reload Studio
          </button>
        </div>
      </div>
    );
  }
}
