'use client';

import { Suspense } from 'react';
import { OAuthCallbackView } from '../../../../components/auth/OAuthCallbackView';

export default function GoogleCallbackPage() {
  return (
    <Suspense fallback={null}>
      <OAuthCallbackView defaultProvider="google" />
    </Suspense>
  );
}
