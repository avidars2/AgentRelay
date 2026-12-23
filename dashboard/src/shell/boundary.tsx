import { Component, type ReactNode } from "react";

// A broken view must not take the global controls with it.
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="callout m-6" data-tone="danger">
      <strong>This view failed to draw.</strong> Your workspace is unaffected. The controls
      above still work. Choose another design, or
      {" "}<button type="button" className="btn btn-quiet"
        onClick={() => this.setState({ failed: false })}>draw it again</button>
    </div>;
  }
}
