import { Component, type ReactNode } from "react";

/** Holds back what cannot be drawn, so one bad item takes only its own place and not the page. */
export class Guard extends Component<
  { instead: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.instead : this.props.children;
  }
}
