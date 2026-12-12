import React, { lazy, useEffect, useRef } from 'react';
import { useStudyDialogs } from '../store/studyDialogsStore';

const BatchReviewPanel = lazy(() => import('./BatchReviewPanel').then((module) => ({ default: module.BatchReviewPanel })));
const PlayOutDialog = lazy(() => import('./PlayOutPanel').then(module => ({ default: module.PlayOutDialog })));
const ProgressModal = lazy(() => import('./ProgressModal').then((module) => ({ default: module.ProgressModal })));

/**
 * Draws whichever study dialog store/studyDialogsStore names, inside
 * Layout's dialog Suspense. Each dialog is its own chunk, fetched on first
 * open. Practice stays Layout's: a request for it is passed up.
 */
export const StudyDialogsHost: React.FC<{
  onOpenPractice: () => void;
  /** Opens a game on the board, as a game not linked to any library item. */
  onOpenGame: (sgf: string) => void;
}> = ({ onOpenPractice, onOpenGame }) => {
  const lesson = useStudyDialogs(state => state.lesson);
  const open = useStudyDialogs((state) => state.open);
  const practiceRequest = useStudyDialogs((state) => state.practiceRequest);
  const seenRequest = useRef(practiceRequest);
  const close = useStudyDialogs((state) => state.close);

  useEffect(() => {
    if (practiceRequest === seenRequest.current) return;
    seenRequest.current = practiceRequest;
    onOpenPractice();
  }, [practiceRequest, onOpenPractice]);

  if (open === 'play-out' && lesson) return <PlayOutDialog {...lesson} onClose={close} />;
  if (open === 'batch-review') {
    return (
      <BatchReviewPanel
        onClose={close}
        onOpenGame={(sgf) => {
          close();
          onOpenGame(sgf);
        }}
      />
    );
  }
  if (open === 'progress') return <ProgressModal onClose={close} />;
  return null;
};

StudyDialogsHost.displayName = 'StudyDialogsHost';
