import { requireLogin } from '@/lib/auth/admin'
import { exception } from './store'
export async function processingAccess() {
  try {
    const s = await requireLogin()
    if (s.role === 'admin') return true
    return (await exception('processing', s.id, s.levelId)) === true
  } catch {
    return false
  }
}
