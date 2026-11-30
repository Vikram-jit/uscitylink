'use client';

import * as React from 'react';
import moment from 'moment';
import { ChevronLeft, ChevronRight, InsertDriveFileOutlined, PictureAsPdfOutlined, ImageOutlined, MovieOutlined } from '@mui/icons-material';
import CloseIcon from '@mui/icons-material/Close';
import { Box, CircularProgress, DialogContent, Tooltip } from '@mui/material';
import Dialog from '@mui/material/Dialog';
import IconButton from '@mui/material/IconButton';
import Slide from '@mui/material/Slide';
import { TransitionProps } from '@mui/material/transitions';
import Typography from '@mui/material/Typography';

import Viewer from './dashboard/documentviewer/viewer-client';

const Transition = React.forwardRef(function Transition(
  props: TransitionProps & {
    children: React.ReactElement<unknown>;
  },
  ref: React.Ref<unknown>
) {
  return <Slide direction="up" ref={ref} {...props} />;
});

interface DocumentDialog {
  open: boolean;
  setOpen?: React.Dispatch<React.SetStateAction<boolean>>;
  documentKey: string;
  onClose?: () => void;
  moveNext?: () => void;
  movePrev?: () => void;
  currentIndex?: number;
  uploadType?: string;
  datetime: string | Date;
}

const VIDEO = ['mp4', 'mkv', 'avi', 'mov', 'flv', 'webm', 'mpeg', 'mpg', 'wmv'];

function fileKind(key: string): { label: string; icon: React.ReactNode } {
  const ext = (key?.split('.').pop() ?? '').toLowerCase();
  if (ext === 'pdf') return { label: 'PDF document', icon: <PictureAsPdfOutlined /> };
  if (VIDEO.includes(ext)) return { label: 'Video', icon: <MovieOutlined /> };
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'bmp'].includes(ext)) return { label: 'Image', icon: <ImageOutlined /> };
  return { label: 'Document', icon: <InsertDriveFileOutlined /> };
}

const sideButtonSx = {
  // fixed: stays in place while a long PDF scrolls underneath
  position: 'fixed',
  top: '50%',
  transform: 'translateY(-50%)',
  zIndex: 6,
  width: 48,
  height: 48,
  color: '#fff',
  bgcolor: 'rgba(17, 19, 23, 0.72)',
  border: '1px solid rgba(255,255,255,0.12)',
  backdropFilter: 'blur(6px)',
  boxShadow: '0 6px 20px rgba(0,0,0,0.35)',
  '&:hover': { bgcolor: 'rgba(17, 19, 23, 0.92)' },
} as const;

export default function DocumentDialog({
  open,
  setOpen,
  documentKey,
  onClose,
  moveNext,
  movePrev,
  currentIndex,
  uploadType,
  datetime,
}: DocumentDialog) {
  const [isLoading, setIsLoading] = React.useState(true);
  const [oldCurrebIndex, setOldCurrentIndex] = React.useState<number | null>(null); // Track loading state
  React.useEffect(() => {
    if (currentIndex) {
      if (currentIndex != oldCurrebIndex) {
        setOldCurrentIndex(currentIndex);
        setIsLoading(true);
      }
      if (oldCurrebIndex != null) {
        setOldCurrentIndex(currentIndex);
      }
    }
  }, [currentIndex]);

  const handleClose = () => {
    setOpen?.(false);
    onClose?.();
  };

  const goPrev = () => {
    movePrev?.();
    if (oldCurrebIndex != null) {
      if (oldCurrebIndex != currentIndex) {
        setIsLoading(true);
      }
    }
  };
  const goNext = () => {
    moveNext?.();
    if (oldCurrebIndex != null) {
      if (oldCurrebIndex != currentIndex) {
        setIsLoading(true);
      }
    }
  };

  const browsing = currentIndex != null;

  // ← / → step through the files like the side arrows (Esc already closes the dialog)
  React.useEffect(() => {
    if (!open || !browsing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') goPrev();
      if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const kind = fileKind(documentKey);
  const fileName = documentKey?.split('/').pop() ?? '';

  return (
    <React.Fragment>
      <Dialog
        maxWidth="md"
        fullScreen
        open={open}
        onClose={handleClose}
        TransitionComponent={Transition}
        PaperProps={{ sx: { bgcolor: '#1f2329' } }}
      >
        {/* Header */}
        <Box
          sx={{
            position: 'sticky',
            top: 0,
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            gap: 1.5,
            px: { xs: 1.5, sm: 2.5 },
            py: 1.25,
            bgcolor: '#16181d',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            color: '#fff',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 40,
              height: 40,
              flexShrink: 0,
              borderRadius: 1.5,
              bgcolor: 'rgba(255,255,255,0.08)',
              color: '#cfd3da',
            }}
          >
            {kind.icon}
          </Box>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Typography variant="subtitle1" noWrap sx={{ fontWeight: 600, lineHeight: 1.3 }} title={fileName}>
              {kind.label}
            </Typography>
            <Typography variant="body2" noWrap sx={{ color: 'rgba(255,255,255,0.6)' }}>
              {datetime ? moment(datetime).format('MMM D, YYYY · h:mm A') : null}
              {datetime && fileName ? '  ·  ' : null}
              {fileName}
            </Typography>
          </Box>
          <Tooltip title="Close (Esc)" arrow>
            <IconButton
              onClick={handleClose}
              aria-label="close"
              sx={{ color: '#e8eaed', '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' } }}
            >
              <CloseIcon />
            </IconButton>
          </Tooltip>
        </Box>

        <DialogContent sx={{ p: 0, position: 'relative', display: 'flex', flexDirection: 'column', bgcolor: '#1f2329' }}>
          <Viewer key={documentKey} uploadType={uploadType} documentKey={documentKey} setLoading={setIsLoading} />

          {isLoading && (
            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                zIndex: 4,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 1.5,
                pointerEvents: 'none',
              }}
            >
              <CircularProgress sx={{ color: '#fff' }} />
              <Typography variant="body2" sx={{ color: 'rgba(255,255,255,0.7)' }}>
                Loading {kind.label.toLowerCase()}…
              </Typography>
            </Box>
          )}

          {browsing && (
            <>
              <Tooltip title="Previous (←)" arrow placement="right">
                <IconButton onClick={goPrev} aria-label="previous" sx={{ ...sideButtonSx, left: { xs: 8, sm: 20 } }}>
                  <ChevronLeft sx={{ fontSize: 32 }} />
                </IconButton>
              </Tooltip>
              <Tooltip title="Next (→)" arrow placement="left">
                <IconButton onClick={goNext} aria-label="next" sx={{ ...sideButtonSx, right: { xs: 8, sm: 20 } }}>
                  <ChevronRight sx={{ fontSize: 32 }} />
                </IconButton>
              </Tooltip>
            </>
          )}
        </DialogContent>
      </Dialog>
    </React.Fragment>
  );
}
