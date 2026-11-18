import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

/**
 * physical_classrooms is where rooms live. GET /api/admin/dokki/classrooms is behind manage_daqqi, which is the schedule's own gate.
 * A room list that cannot be fetched is an empty dropdown, not a broken screen — the rest of the schedule works without it.
 */
export function useDokkiRooms() {
  const [daqqiRooms, setDaqqiRooms] = useState<{ name: string; capacity: number }[]>([]);
  const reloadRooms = useCallback(async () => {
    try {
      const rows = await mysqlAdmin.adminGet<{ name?: string; capacity?: number }[]>('/admin/dokki/classrooms');
      setDaqqiRooms((Array.isArray(rows) ? rows : [])
        .map(row => ({ name: String(row.name || ''), capacity: Number(row.capacity) || 0 }))
        .filter(room => room.name));
    } catch {
      setDaqqiRooms([]);
    }
  }, []);
  useEffect(() => { void reloadRooms(); }, [reloadRooms]);
  return { daqqiRooms, reloadRooms };
}
