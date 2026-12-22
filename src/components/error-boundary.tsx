import { Component, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { hasError: boolean; message: string };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : "Something went wrong.",
    };
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#161618] px-6 text-center text-[#f5f5f7]">
        <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#222225] p-6">
          <h1 className="text-lg font-semibold">Something interrupted the view</h1>
          <p className="mt-2 text-sm text-[#98989f]">
            Your saved prompts and local data were not removed. Reload to continue.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 inline-flex h-10 items-center justify-center rounded-xl bg-[#0a84ff] px-4 text-sm font-semibold text-white hover:bg-[#2994ff]"
          >
            Reload app
          </button>
        </div>
      </div>
    );
  }
}
