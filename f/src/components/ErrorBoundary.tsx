import React from 'react'

interface Props {
  children: React.ReactNode
}

interface State {
  hasError: boolean
}

/**
 * Last-resort render guard. A malformed payload or a stale cached bundle
 * must degrade to a recoverable screen, never a blank page or a raw
 * TypeError shown to the user. Detail goes to the console for debugging.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(): State {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Render error caught by ErrorBoundary:', error, info.componentStack)
  }

  private recover = () => {
    // Reset the boundary first, then navigate; if the same tree crashes
    // again the boundary re-engages instead of looping silently.
    this.setState({ hasError: false }, () => {
      if (window.location.pathname !== '/dashboard') {
        window.location.assign('/dashboard')
      }
    })
  }

  private reload = () => {
    window.location.reload()
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="card-n rounded-[20px] p-8 flex flex-col items-center gap-4 text-center max-w-md">
          <p className="font-display text-[20px] text-terra-ink">Something went wrong</p>
          <p className="text-[13px] text-faint">
            This screen hit an unexpected problem. Your data is safe — try
            returning to the dashboard, or reload the page.
          </p>
          <div className="flex gap-3">
            <button
              onClick={this.recover}
              className="press raised-sm rounded-full px-5 py-2 text-[13px] font-semibold text-ink-dim"
            >
              Back to Dashboard
            </button>
            <button
              onClick={this.reload}
              className="press raised-sm rounded-full px-5 py-2 text-[13px] font-semibold text-ink-dim"
            >
              Reload page
            </button>
          </div>
        </div>
      </div>
    )
  }
}
