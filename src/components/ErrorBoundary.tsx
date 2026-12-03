import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { sanitizeUiErrorMessage } from '../lib/firebase.ts';
import { isDynamicImportError } from '../utils/lazyWithRetry.ts';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    if (isDynamicImportError(error)) {
      return {
        hasError: true,
        message:
          'تم تحديث ملفات المنظومة أو انقطع الاتصال مؤقتًا أثناء تحميل هذه الشاشة. اضغط «إعادة تحميل المنظومة» للمتابعة.',
      };
    }
    return {
      hasError: true,
      message: sanitizeUiErrorMessage(error, 'حدث خطأ غير متوقع في واجهة المنظومة.'),
    };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen bg-slate-50 flex items-center justify-center p-6"
        >
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-rose-700">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-lg font-bold">تعذر عرض هذه الشاشة</h2>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              إعادة تحميل المنظومة
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
