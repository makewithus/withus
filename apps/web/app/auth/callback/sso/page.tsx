'use client';

import { Suspense } from 'react';
import { OAuthCallbackView } from '../../../../components/auth/OAuthCallbackView';

export default function SsoCallbackPage() {
  return (
    <Suspense fallback={null}>
      <OAuthCallbackView />
    </Suspense>
  );
}

