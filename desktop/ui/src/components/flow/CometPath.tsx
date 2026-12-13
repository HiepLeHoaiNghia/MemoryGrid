// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261110-integrate-neural-brain-view
import styles from './flow-motion.module.css';

export type CometMode = 'strong' | 'hover';

interface CometPathProps {
  /** The SVG path geometry (d) of the edge it rides. */
  d: string;
  /** Strong for selected path; hover for hovered path. */
  mode?: CometMode;
  /** The neon accent colour of the travelling laser dot. */
  accent?: string;
}

/**
 * Comet path animation:
 * A second SVG path on top with pathLength=1 and stroke-dasharray walking end-to-end.
 */
export function CometPath({ d, mode = 'strong', accent = '#38bdf8' }: CometPathProps) {
  return (
    <path
      className={mode === 'hover' ? styles.flowEdgeCometHover : styles.flowEdgeComet}
      d={d}
      pathLength={1}
      data-comet={mode}
      style={{
        ['--flow-comet-accent' as string]: accent
      }}
    />
  );
}
