import type { Metadata } from 'next'
import { LegalPage } from '@/app/legal/Document'
import { TERMS } from '@/lib/legal/documents'

export const metadata: Metadata = {
  title: 'terms — typd',
  description: 'What you agree to by using typd.',
}

export default function Page() {
  return <LegalPage document={TERMS} />
}
