import { Component, type ReactNode } from 'react';
import { Banner } from './ui';

const RELOADED = 'reloaded-for-update';

/** After a release the old page asks for code that is gone: reload once to get the new one. */
export const isStaleCode = (e: unknown) =>
  e instanceof Error && /dynamically imported module|Importing a module script failed/i.test(e.message);

/** A screen that breaks shows a way back instead of a blank page. */
export class ErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  componentDidCatch(error: unknown) {
    // At most once a minute, so code that is still missing shows the message instead of reloading forever.
    if (isStaleCode(error) && Date.now() - Number(sessionStorage.getItem(RELOADED)) > 60_000) {
      sessionStorage.setItem(RELOADED, String(Date.now()));
      location.reload();
      return;
    }
    // Reported like any other uncaught error, so it shows under Recent errors.
    reportError(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="narrow">
        <Banner tone="bad">
          <p>Something went wrong on this screen. Nothing you saved is lost.</p>
        </Banner>
        <button className="primary" onClick={() => location.reload()}>
          Reload the page
        </button>
      </main>
    );
  }
}
