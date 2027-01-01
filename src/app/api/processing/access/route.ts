import {processingAccess} from '@/lib/house/access'
export const dynamic='force-dynamic'
export async function GET(){return Response.json({allowed:await processingAccess()},{headers:{'Cache-Control':'private, no-store'}})}