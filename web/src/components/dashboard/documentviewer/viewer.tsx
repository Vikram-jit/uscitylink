'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Add,
  ChevronLeft,
  ChevronRight,
  Download,
  ErrorOutline,
  FitScreen,
  Remove,
  RotateRight,
} from '@mui/icons-material';
import { Box, Button, CircularProgress, Divider, IconButton, Tooltip, Typography } from '@mui/material';
import { Document, Page, pdfjs } from 'react-pdf';
import { TransformComponent, TransformWrapper, useControls } from 'react-zoom-pan-pinch';

import 'react-pdf/dist/Page/AnnotationLayer.css';

import Image from 'next/image';
import ReactPlayer from 'react-player';

import DropdownButton from './dropdown_button';
import { socketUrl } from '@/lib/serverUrl';

const options = {
  cMapUrl: `https://unpkg.com/pdfjs-dist@${pdfjs.version}/cmaps/`,
};
interface Viewer {
  documentKey: string;
  setLoading?: React.Dispatch<React.SetStateAction<boolean>>;
  uploadType?: string;
}

const VIDEO_EXTENSIONS = ['mp4', 'mkv', 'avi', 'mov', 'flv', 'webm', 'mpeg', 'mpg', 'wmv'];
/** Widest a PDF page is drawn at 100% */
const PDF_MAX_WIDTH = 900;
const PDF_ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5];

// ---- shared look -------------------------------------------------------------------------------

/** Dark viewing area every file type sits on */
const stageSx = {
  position: 'relative',
  width: '100%',
  minHeight: '100%',
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  bgcolor: '#1f2329',
} as const;

/** Floating control bar at the top of the stage */
function Toolbar({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        position: 'sticky',
        top: 16,
        zIndex: 5,
        mt: 2,
        mb: 2,
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        px: 1,
        py: 0.5,
        borderRadius: 999,
        bgcolor: 'rgba(17, 19, 23, 0.88)',
        backdropFilter: 'blur(8px)',
        border: '1px solid rgba(255,255,255,0.08)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
        color: '#fff',
        maxWidth: 'calc(100% - 32px)',
        flexWrap: 'wrap',
        justifyContent: 'center',
      }}
    >
      {children}
    </Box>
  );
}

function ToolButton({
  title,
  onClick,
  disabled,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip title={title} arrow>
      <span>
        <IconButton
          size="small"
          onClick={onClick}
          disabled={disabled}
          aria-label={title}
          sx={{
            color: '#e8eaed',
            '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' },
            '&.Mui-disabled': { color: 'rgba(255,255,255,0.3)' },
          }}
        >
          {children}
        </IconButton>
      </span>
    </Tooltip>
  );
}

const ToolDivider = () => (
  <Divider orientation="vertical" flexItem sx={{ mx: 0.5, my: 0.75, borderColor: 'rgba(255,255,255,0.16)' }} />
);

function ToolLabel({ children }: { children: React.ReactNode }) {
  return (
    <Typography
      variant="body2"
      sx={{ px: 1, minWidth: 56, textAlign: 'center', color: '#e8eaed', fontVariantNumeric: 'tabular-nums' }}
    >
      {children}
    </Typography>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', p: 6, color: '#e8eaed' }}>
      {children}
    </Box>
  );
}

function LoadFailed({ what, onDownload }: { what: string; onDownload?: () => void }) {
  return (
    <Centered>
      <Box sx={{ textAlign: 'center', maxWidth: 360 }}>
        <ErrorOutline sx={{ fontSize: 48, color: 'rgba(255,255,255,0.5)', mb: 1 }} />
        <Typography variant="subtitle1" sx={{ color: '#fff' }}>
          This {what} couldn&apos;t be shown
        </Typography>
        <Typography variant="body2" sx={{ color: 'rgba(255,255,255,0.6)', mt: 0.5 }}>
          The file may still be uploading or is no longer available.
        </Typography>
        {onDownload ? (
          <Button onClick={onDownload} startIcon={<Download />} variant="outlined" sx={{ mt: 2, color: '#fff', borderColor: 'rgba(255,255,255,0.4)' }}>
            Try downloading
          </Button>
        ) : null}
      </Box>
    </Centered>
  );
}

// ---- image ---------------------------------------------------------------------------------------

/** Zoom buttons: must sit inside the TransformWrapper */
function ZoomControls() {
  const { zoomIn, zoomOut, resetTransform } = useControls();
  return (
    <>
      <ToolButton title="Zoom out" onClick={() => zoomOut()}>
        <Remove fontSize="small" />
      </ToolButton>
      <ToolButton title="Zoom in" onClick={() => zoomIn()}>
        <Add fontSize="small" />
      </ToolButton>
      <ToolButton title="Reset zoom" onClick={() => resetTransform()}>
        <FitScreen fontSize="small" />
      </ToolButton>
    </>
  );
}

export default function Viewer({ documentKey, setLoading, uploadType }: Viewer) {
  // Each click turns a further 90° (kept cumulative so the animation always turns clockwise)
  const [rotation, setRotation] = useState(0);
  const handleRotate = () => setRotation((r) => r + 90);

  const [numPages, setNumPages] = useState<number>(0);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [pdfZoom, setPdfZoom] = useState<number>(1);
  const [stageWidth, setStageWidth] = useState<number>(PDF_MAX_WIDTH);
  const [isClient, setIsClient] = useState(false); // To track if we're on the client-side
  const [isLoading, setIsLoading] = useState(true); // Track loading state
  const [failed, setFailed] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const handleLoadingComplete = useCallback(() => {
    setIsLoading(false);
    setLoading?.(false);
  }, [setLoading]);
  const handleLoadFailed = useCallback(() => {
    setFailed(true);
    handleLoadingComplete();
  }, [handleLoadingComplete]);

  const key = documentKey;
  const extension = (key.split('.').pop() ?? '').toLowerCase();
  // Until the upload to S3 finishes (or if it failed) the file is only on the API server
  const onServer = uploadType === 'not-upload' || uploadType === 'local' || uploadType === 'failed';
  const fileUrl = onServer ? `${socketUrl()}/uscitylink/${key}` : `https://ciity-sms.s3.us-west-1.amazonaws.com/uscitylink/${key}`;
  const fileName = key.split('/').pop() ?? 'document.pdf';

  function onDocumentLoadSuccess({ numPages }: { numPages: number }): void {
    setNumPages(numPages);
    handleLoadingComplete();
  }

  // The PDF page follows the width of the viewing area (phone → full width, desktop → up to 900px)
  useEffect(() => {
    setIsClient(true);
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setStageWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Load PDF.js worker only on the client
  useEffect(() => {
    if (isClient) {
      pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/legacy/build/pdf.worker.min.mjs`;
    }
  }, [isClient]);

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = fileUrl;
    link.download = fileName;
    link.click();
  };

  // Spinner of its own only when no dialog around it shows one
  const ownSpinner = isLoading && !setLoading && !failed;

  // ---- video ----
  if (VIDEO_EXTENSIONS.includes(extension)) {
    return (
      <Box ref={stageRef} sx={{ ...stageSx, justifyContent: 'center', p: { xs: 2, md: 4 } }}>
        {ownSpinner && (
          <Centered>
            <CircularProgress sx={{ color: '#fff' }} />
          </Centered>
        )}
        {failed ? (
          <LoadFailed what="video" onDownload={handleDownload} />
        ) : (
          <Box
            sx={{
              width: '100%',
              maxWidth: 1100,
              aspectRatio: '16 / 9',
              borderRadius: 2,
              overflow: 'hidden',
              bgcolor: '#000',
              boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
            }}
          >
            <ReactPlayer
              controls={true}
              url={
                onServer
                  ? `${socketUrl()}/uscitylink/${key}`
                  : `https://ciity-sms.s3.us-west-1.amazonaws.com/uscitylink/video/${key}`
              }
              width="100%"
              height="100%"
              onReady={handleLoadingComplete}
              onError={handleLoadFailed}
            />
          </Box>
        )}
      </Box>
    );
  }

  // ---- image ----
  if (extension !== 'pdf') {
    return (
      <Box ref={stageRef} sx={stageSx}>
        <TransformWrapper initialScale={1} minScale={0.5} maxScale={3} centerOnInit={true}>
          <Toolbar>
            <ZoomControls />
            <ToolDivider />
            <ToolButton title={`Rotate (${((rotation % 360) + 360) % 360}°)`} onClick={handleRotate}>
              <RotateRight fontSize="small" />
            </ToolButton>
            <ToolDivider />
            <DropdownButton btnName="Download" fileName={`uscitylink/${key}`} variant="toolbar" />
          </Toolbar>

          {ownSpinner && (
            <Centered>
              <CircularProgress sx={{ color: '#fff' }} />
            </Centered>
          )}
          {failed ? (
            <LoadFailed what="image" onDownload={handleDownload} />
          ) : (
            <TransformComponent
              wrapperStyle={{ width: '100%', flex: 1, minHeight: 'calc(100vh - 180px)' }}
              contentStyle={{ width: '100%', minHeight: 'calc(100vh - 180px)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Image
                src={fileUrl}
                alt={fileName}
                width={1020}
                height={1020}
                style={{
                  objectFit: 'contain',
                  width: 'auto',
                  height: 'auto',
                  maxWidth: 'min(1020px, 92vw)',
                  maxHeight: 'calc(100vh - 220px)',
                  transform: `rotate(${rotation}deg)`,
                  transition: 'transform 0.3s ease',
                  borderRadius: 4,
                  boxShadow: '0 12px 40px rgba(0,0,0,0.5)',
                  background: '#fff',
                }}
                onLoadingComplete={handleLoadingComplete}
                onError={handleLoadFailed}
                unoptimized={true}
              />
            </TransformComponent>
          )}
        </TransformWrapper>
      </Box>
    );
  }

  // ---- PDF ----
  const zoomIndex = PDF_ZOOMS.indexOf(pdfZoom);
  const pageWidth = Math.max(200, Math.min(stageWidth - 32, PDF_MAX_WIDTH)) * pdfZoom;

  return (
    <Box ref={stageRef} sx={stageSx}>
      <Toolbar>
        <ToolButton title="Previous page" disabled={pageNumber <= 1} onClick={() => setPageNumber(pageNumber - 1)}>
          <ChevronLeft fontSize="small" />
        </ToolButton>
        <ToolLabel>
          {numPages ? `${pageNumber} / ${numPages}` : '– / –'}
        </ToolLabel>
        <ToolButton title="Next page" disabled={pageNumber >= numPages} onClick={() => setPageNumber(pageNumber + 1)}>
          <ChevronRight fontSize="small" />
        </ToolButton>
        <ToolDivider />
        <ToolButton title="Zoom out" disabled={zoomIndex <= 0} onClick={() => setPdfZoom(PDF_ZOOMS[zoomIndex - 1])}>
          <Remove fontSize="small" />
        </ToolButton>
        <ToolLabel>{Math.round(pdfZoom * 100)}%</ToolLabel>
        <ToolButton
          title="Zoom in"
          disabled={zoomIndex >= PDF_ZOOMS.length - 1}
          onClick={() => setPdfZoom(PDF_ZOOMS[zoomIndex + 1])}
        >
          <Add fontSize="small" />
        </ToolButton>
        <ToolButton title="Fit width" disabled={pdfZoom === 1} onClick={() => setPdfZoom(1)}>
          <FitScreen fontSize="small" />
        </ToolButton>
        <ToolDivider />
        <ToolButton title="Download PDF" onClick={handleDownload}>
          <Download fontSize="small" />
        </ToolButton>
      </Toolbar>

      {isClient && (
        <Box sx={{ width: '100%', overflowX: 'auto', display: 'flex', justifyContent: 'safe center', px: 2, pb: 4 }}>
          <Document
            options={options}
            file={fileUrl}
            onLoadSuccess={onDocumentLoadSuccess}
            onLoadError={handleLoadFailed}
            loading={
              setLoading ? null : (
                <Centered>
                  <CircularProgress sx={{ color: '#fff' }} />
                </Centered>
              )
            }
            error={<LoadFailed what="PDF" onDownload={handleDownload} />}
          >
            <Box sx={{ boxShadow: '0 12px 40px rgba(0,0,0,0.5)', borderRadius: 1, overflow: 'hidden', bgcolor: '#fff' }}>
              <Page
                pageNumber={pageNumber}
                width={pageWidth}
                renderTextLayer={false}
                loading={<Box sx={{ width: pageWidth, height: pageWidth * 1.294, bgcolor: '#fff' }} />}
              />
            </Box>
          </Document>
        </Box>
      )}
    </Box>
  );
}
