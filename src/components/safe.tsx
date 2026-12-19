import { Component, type ReactNode } from "react";

/** Contains a failure to its own corner of the screen; the planet keeps turning. */
export class Safe extends Component<{ children: ReactNode; fallback?: ReactNode; resetKey?: unknown }, { failed: boolean; key: unknown }> {
  state = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: { resetKey?: unknown }, state: { failed: boolean; key: unknown }) {
    if (props.resetKey !== state.key) return { failed: false, key: props.resetKey };
    return null;
  }

  componentDidCatch(err: unknown) {
    console.warn("[theworlder] contained:", err);
  }

  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}
