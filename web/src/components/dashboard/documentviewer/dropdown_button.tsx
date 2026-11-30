import { useState } from 'react';
import { Download, Image as ImageIcon, PictureAsPdf } from '@mui/icons-material';
import { Button, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip } from '@mui/material';
import LoaderDialog from '@/components/LoaderDialog';
import { useDispatch } from 'react-redux';
import { hideLoader, showLoader } from '@/redux/slices/loaderSlice';
import { apiUrl } from '@/lib/serverUrl';

export default function DropdownButton({
  btnName,
  fileName,
  variant = 'button',
}: {
  btnName: string;
  fileName: string;
  /** "toolbar": a download icon for the document viewer's dark toolbar */
  variant?: 'button' | 'toolbar';
}) {
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const dispatch = useDispatch();
  const open = Boolean(anchorEl);

  const downloadFile = async (url: string, filename: string, type: string) => {
    try {
      dispatch(showLoader());
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('custom-auth-token')}`,
        },
      });

      if (!response.ok) {
        dispatch(hideLoader());
        throw new Error('Network response was not ok');
      }

      const blob = await response.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.setAttribute('download', `${filename?.split('.')?.[0]}.${type}`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      dispatch(hideLoader());
      setAnchorEl(null);
    } catch (error) {
      dispatch(hideLoader());
      console.error('Download failed:', error);
    }
  };
  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    setAnchorEl(event.currentTarget);
  };

  const handleClose = () => {
    setAnchorEl(null);
  };

  return (
    <div>
      <LoaderDialog />
      {variant === 'toolbar' ? (
        <Tooltip title={btnName} arrow>
          <IconButton
            size="small"
            aria-label={btnName}
            aria-controls={open ? 'dropdown-menu' : undefined}
            aria-haspopup="true"
            onClick={handleClick}
            sx={{ color: '#e8eaed', '&:hover': { bgcolor: 'rgba(255,255,255,0.1)' } }}
          >
            <Download fontSize="small" />
          </IconButton>
        </Tooltip>
      ) : (
        <Button
          aria-controls={open ? 'dropdown-menu' : undefined}
          aria-haspopup="true"
          onClick={handleClick}
          variant="contained"
          color={'secondary'}
        >
          {btnName}
        </Button>
      )}
      <Menu
        id="dropdown-menu"
        anchorEl={anchorEl}
        open={open}
        onClose={handleClose}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { mt: 1, minWidth: 180 } } }}
        MenuListProps={{
          'aria-labelledby': 'dropdown-button',
        }}
      >
        <MenuItem
          onClick={() =>
            downloadFile(
              `${apiUrl()}media/convertAndDownload/${encodeURIComponent(fileName)}`,
              fileName,
              'jpg'
            )
          }
        >
          <ListItemIcon>
            <ImageIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Download as JPG" />
        </MenuItem>
        <MenuItem
          onClick={() =>
            downloadFile(
              `${apiUrl()}media/convertAndDownloadPdf/${encodeURIComponent(fileName)}`,
              fileName,
              'pdf'
            )
          }
        >
          <ListItemIcon>
            <PictureAsPdf fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Download as PDF" />
        </MenuItem>
      </Menu>
    </div>
  );
}
