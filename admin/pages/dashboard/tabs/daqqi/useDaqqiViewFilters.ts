import { useState } from 'react';
import { useRememberedState } from '../../../../lib/rememberedState';

export const useDaqqiViewFilters = () => {
  const [daqqiView, setDaqqiView] = useRememberedState<'table' | 'calendar'>('dokki.view', 'table');
  const [daqqiFilterCourse, setDaqqiFilterCourse] = useRememberedState('dokki.course', '');
  const [daqqiFilterInstructor, setDaqqiFilterInstructor] = useRememberedState('dokki.instructor', '');
  const [daqqiFilterDay, setDaqqiFilterDay] = useRememberedState('dokki.day', '');
  const [daqqiFilterTimeSlot, setDaqqiFilterTimeSlot] = useRememberedState('dokki.slot', '');
  const [daqqiFilterStatus, setDaqqiFilterStatus] = useRememberedState('dokki.status', '');
  const [daqqiFilterReception, setDaqqiFilterReception] = useRememberedState('dokki.reception', '');

  const hasDaqqiFilters = Boolean(
    daqqiFilterCourse ||
    daqqiFilterInstructor ||
    daqqiFilterDay ||
    daqqiFilterTimeSlot ||
    daqqiFilterStatus ||
    daqqiFilterReception,
  );

  const clearDaqqiFilters = () => {
    setDaqqiFilterCourse('');
    setDaqqiFilterInstructor('');
    setDaqqiFilterDay('');
    setDaqqiFilterTimeSlot('');
    setDaqqiFilterStatus('');
    setDaqqiFilterReception('');
  };

  return {
    daqqiView,
    setDaqqiView,
    daqqiFilterCourse,
    setDaqqiFilterCourse,
    daqqiFilterInstructor,
    setDaqqiFilterInstructor,
    daqqiFilterDay,
    setDaqqiFilterDay,
    daqqiFilterTimeSlot,
    setDaqqiFilterTimeSlot,
    daqqiFilterStatus,
    setDaqqiFilterStatus,
    daqqiFilterReception,
    setDaqqiFilterReception,
    hasDaqqiFilters,
    clearDaqqiFilters,
  };
};
