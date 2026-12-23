import { Component, type ReactNode } from "react";

type Props = {
  children: ReactNode;
  // Shown in place of the message for a whole view. retry draws the children again.
  fallback?: (retry: () => void) => ReactNode;
};

// A broken part must not take the global controls or the page with it.
export class Boundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  retry = () => this.setState({ failed: false });
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback) return this.props.fallback(this.retry);
    return <div role="alert" className="callout m-6" data-tone="danger">
      <strong>This view failed to draw.</strong> Your workspace is unaffected. The controls
      above still work. Choose another design, or
      {" "}<button type="button" className="btn btn-quiet" onClick={this.retry}>draw it again</button>
    </div>;
  }
}
