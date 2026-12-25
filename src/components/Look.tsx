import { useEffect, useRef, useState } from 'react';
import { drawPage } from '../lib/pdf.ts';
import type { Box } from '../lib/shape.ts';

/** The place on the page that a question is about. The page is as large as on paper, and moves in a small window. */
export function Look({ file, page, box }: { file: Pick<File, 'name' | 'arrayBuffer'>; page: number; box: Box }) {
  const view = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'waits' | 'there' | 'failed'>('waits');
  useEffect(() => {
    const look = new AbortController();
    drawPage(file, page, look.signal).then(
      (canvas) => {
        const outer = view.current;
        if (look.signal.aborted || !outer) return;
        const leaf = outer.firstElementChild as HTMLElement;
        leaf.prepend(canvas);
        const [left, wide] = [box.x * leaf.clientWidth, box.w * leaf.clientWidth];
        // A field wider than the window is shown from where its text starts.
        outer.scrollLeft = left - Math.max(12, (outer.clientWidth - wide) / 2);
        outer.scrollTop = (box.y + box.h / 2) * leaf.clientHeight - outer.clientHeight / 2;
        setState('there');
      },
      () => look.signal.aborted || setState('failed'),
    );
    return () => look.abort();
  }, [file, page, box]);
  if (state === 'failed') return <p className="why">The page could not be drawn. Open {file.name} to see it.</p>;
  const share = (n: number) => `${n * 100}%`;
  return (
    <div className="look" ref={view} tabIndex={0} role="region" aria-label={`Page ${page} of ${file.name}`}>
      <div aria-busy={state === 'waits'}>
        <i style={{ left: share(box.x), top: share(box.y), width: share(box.w), height: share(box.h) }} />
      </div>
    </div>
  );
}
