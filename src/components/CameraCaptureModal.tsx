import React from 'react';
import { FaCamera, FaTimes } from 'react-icons/fa';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useInitialDialogFocus } from '../hooks/useInitialDialogFocus';
import { useT } from '../i18n/useT';

interface CameraCaptureModalProps {
  onCapture: (file: File) => void;
  onClose: () => void;
}

// Held as catalog keys and worded at render, in the reader's language.
const CAMERA_ACCESS_ERROR = 'camera.error.access';
const CAMERA_UNAVAILABLE_ERROR = 'camera.error.unavailable';
const CAMERA_NOT_READY_ERROR = 'camera.error.notReady';
const CAMERA_FRAME_ERROR = 'camera.error.frame';
type CameraError =
  | typeof CAMERA_ACCESS_ERROR
  | typeof CAMERA_UNAVAILABLE_ERROR
  | typeof CAMERA_NOT_READY_ERROR
  | typeof CAMERA_FRAME_ERROR;

const stopCameraStream = (stream: MediaStream | null) => {
  stream?.getTracks().forEach((track) => track.stop());
};

const makeCameraPhotoFileName = () => `board-photo-${Date.now()}.jpg`;

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({ onCapture, onClose }) => {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const closedRef = React.useRef(false);
  const t = useT();
  const [error, setError] = React.useState<CameraError | null>(null);
  const [ready, setReady] = React.useState(false);
  const [capturing, setCapturing] = React.useState(false);

  const stopCamera = React.useCallback(() => {
    stopCameraStream(streamRef.current);
    streamRef.current = null;
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    // The cleanup marks the modal closed; a remount (StrictMode runs effects
    // twice in development) has to reopen it, or every capture is discarded
    // and the shutter sticks on "Capturing...".
    closedRef.current = false;
    const mediaDevices = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;

    if (!mediaDevices?.getUserMedia) {
      setError(CAMERA_UNAVAILABLE_ERROR);
      return () => undefined;
    }

    void mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stopCameraStream(stream);
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch(() => {
        if (!cancelled) setError(CAMERA_ACCESS_ERROR);
      });

    return () => {
      cancelled = true;
      closedRef.current = true;
      stopCamera();
    };
  }, [stopCamera]);

  const handleClose = React.useCallback(() => {
    closedRef.current = true;
    stopCamera();
    onClose();
  }, [onClose, stopCamera]);
  useEscapeToClose(handleClose);
  const dialogRef = useInitialDialogFocus<HTMLDivElement>();

  const handleCapture = React.useCallback(() => {
    const video = videoRef.current;
    if (!video?.videoWidth || !video.videoHeight) {
      setError(CAMERA_NOT_READY_ERROR);
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setError(CAMERA_FRAME_ERROR);
      return;
    }

    setCapturing(true);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (closedRef.current) return;
        setCapturing(false);
        if (!blob) {
          setError(CAMERA_FRAME_ERROR);
          return;
        }
        closedRef.current = true;
        stopCamera();
        onCapture(new File([blob], makeCameraPhotoFileName(), { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.92,
    );
  }, [onCapture, stopCamera]);

  const canCapture = ready && !capturing && !error;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-3 mobile-safe-inset mobile-safe-area-bottom"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="camera-capture-title"
        data-camera-capture-modal="true"
        className="ui-panel flex h-full max-h-[720px] w-full max-w-2xl flex-col overflow-hidden rounded-lg border shadow-xl"
      >
        <div className="ui-bar flex items-center justify-between border-b border-[var(--ui-border)] px-3 py-2">
          <h3 id="camera-capture-title" className="flex items-center gap-2 text-base font-semibold text-[var(--ui-text)]">
            <FaCamera aria-hidden="true" />
            {t('photo.camera')}
          </h3>
          <button
            type="button"
            className="ui-control grid place-items-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            onClick={handleClose}
            aria-label={t('camera.close')}
          >
            <FaTimes aria-hidden="true" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 place-items-center bg-black">
          {error ? (
            <div
              className="m-4 rounded-lg border border-[var(--ui-danger)] bg-[var(--ui-danger-soft)] px-4 py-3 text-sm font-medium text-[var(--ui-danger)]"
              role="alert"
              data-camera-capture-error="true"
            >
              {t(error)}
            </div>
          ) : (
            <video
              ref={videoRef}
              className="h-full max-h-full w-full object-contain"
              autoPlay
              playsInline
              muted
              onLoadedMetadata={() => setReady(true)}
              onCanPlay={() => setReady(true)}
              data-camera-capture-video="true"
            />
          )}
        </div>

        <div className="ui-bar flex items-center justify-between gap-3 border-t border-[var(--ui-border)] px-3 py-3">
          <button
            type="button"
            className="min-h-11 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] px-4 py-2 text-sm font-semibold text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text)]"
            onClick={handleClose}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="min-h-11 rounded-lg border border-[var(--ui-accent)] bg-[var(--ui-accent)] px-4 py-2 text-sm font-semibold text-[var(--ui-accent-contrast)] disabled:cursor-not-allowed disabled:opacity-50"
            onClick={handleCapture}
            disabled={!canCapture}
            aria-label={t('camera.capture.label')}
            data-camera-capture-shutter="true"
          >
            {capturing ? t('camera.capturing') : t('camera.capture')}
          </button>
        </div>
      </div>
    </div>
  );
};
