'use client';

import * as React from 'react';
import { Container } from '@mui/material';

import { AdminGuard } from '@/components/dashboard/automation/AdminGuard';
import { DriverChatReport } from '@/components/dashboard/reports/DriverChatReport';

// Admin → Reports: staff performance on the driver chat
export default function Page(): React.JSX.Element {
  return (
    <Container maxWidth="xl" sx={{ py: '48px' }}>
      <AdminGuard>
        <DriverChatReport />
      </AdminGuard>
    </Container>
  );
}
