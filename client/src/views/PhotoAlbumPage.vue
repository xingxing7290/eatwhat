<script setup>
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '@/services/api';
import { resolveUploadedImage, handleUploadedImageError } from '@/utils/uploadedImage.mjs';
import { currentSessionScope, sessionIsCurrent } from '@/services/sessionScope';
import placeholder from '@/assets/meal-placeholder.svg';

const loading = ref(false);
const route = useRoute();
const router = useRouter();
const monthKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const validAlbumMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && Number(value.slice(0, 4)) >= 100 && Number(value.slice(0, 4)) <= 9998;
const validAlbumDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const currentMonth = ref(monthKey(new Date()));
const month = ref(currentMonth.value);
let clockTimer = null;
const refreshCurrentMonth = () => { currentMonth.value = monthKey(new Date()); };
const canMoveMonth = offset => {
  if (!validAlbumMonth(month.value)) return false;
  const [year, part] = month.value.split('-').map(Number);
  const index = year * 12 + part - 1 + offset;
  return index >= 100 * 12 && index <= 9998 * 12 + 11;
};
const disabledMonth = date => date.getFullYear() < 100 || date.getFullYear() > 9998;
const data = ref({ photos: [], total: 0 });
const failedPhotos = ref(new Set());
const failedPreviews = ref(new Set());
const retryingPhotos = ref(new Set());
const photoAttempts = ref({});
const gridAttempts = ref({});
const page = ref(1);
const loadedPage = ref(1);
const pageSize = 24;
const selectedIndex = ref(null);
const photoGrid = ref(null);
const viewerPreview = ref(null);
const photoLinkInput = ref(null);
const copyingPhotoLink = ref(false);
const photoLinkNotice = ref('');
const manualPhotoLink = ref('');
let photoLinkEpoch = 0;
const clearPhotoLink = () => { photoLinkEpoch++; photoLinkNotice.value = ''; manualPhotoLink.value = ''; };
const retryButton = ref(null);
const refreshButton = ref(null);
const previousMonthButton = ref(null);
const returnFocusIndex = ref(null);
let viewerEpoch = 0;
let focusAfterLoad = false;
const selected = computed(() => selectedIndex.value === null ? null : data.value.photos[selectedIndex.value] || null);
const lastPage = computed(() => Math.max(1, Math.ceil(data.value.total / pageSize)));
const pageJump = ref('');
const pageJumpError = ref('');
const pageJumpInput = ref(null);
watch([month, page], () => { pageJump.value = ''; pageJumpError.value = ''; });
const photoPosition = computed(() => selectedIndex.value === null ? 0 : (loadedPage.value - 1) * pageSize + selectedIndex.value + 1);
const visibleRange = computed(() => data.value.photos.length ? `本页第 ${(loadedPage.value - 1) * pageSize + 1}–${(loadedPage.value - 1) * pageSize + data.value.photos.length} 张` : '');
const reviewMonth = computed(() => /^\d{4}-(0[1-9]|1[0-2])$/.test(month.value) && Number(month.value.slice(0, 4)) >= 2000 && Number(month.value.slice(0, 4)) <= 2100 ? month.value : '');
const loadError = ref('');
const locateNotice = ref('');
const locateRetry = ref(false);
let locatedTarget = null;
let initialized = false;
let loadSequence = 0;
const syncAlbumLocation = () => {
  if (route.name !== 'photoAlbum') return;
  const query = { month: month.value, ...(page.value > 1 ? { page: String(page.value) } : {}) };
  if (route.query.month === query.month && (route.query.page || undefined) === query.page && !['memoryId', 'photoIndex', 'fingerprint'].some(key => route.query[key] !== undefined) && Object.keys(route.query).every(key => key === 'month' || key === 'page')) return;
  void router.replace({ name: 'photoAlbum', query });
};
const mealTypeText = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐', other: '其它' };
const linkedMealId = meal => {
  const id = meal?._id || meal?.id;
  return typeof id === 'string' && /^[a-z\d_-]{1,128}$/i.test(id) && typeof meal?.name === 'string' && meal.name.trim() ? id : '';
};
const focusPhoto = (onlyIfUnfocused = false) => {
  if (loading.value || selectedIndex.value !== null || returnFocusIndex.value === null) return;
  if (onlyIfUnfocused && document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected) return;
  if (loadError.value) retryButton.value?.$el?.focus();
  else (photoGrid.value?.querySelectorAll('.photo-card')[returnFocusIndex.value] || previousMonthButton.value?.$el)?.focus();
};
const schedulePhotoFocus = async () => { await nextTick(); focusPhoto(); };
const openPhoto = index => { clearLocationLink(); viewerEpoch++; returnFocusIndex.value = index; selectedIndex.value = index; };
const closeViewer = () => {
  if (selectedIndex.value === null) return;
  cancelPhotoRetry(selected.value);
  returnFocusIndex.value = selectedIndex.value;
  viewerEpoch++;
  selectedIndex.value = null;
  photoLinkNotice.value = ''; manualPhotoLink.value = '';
  if (loading.value) focusAfterLoad = true;
};
const load = async (openAt = null, viewerToken = null) => {
  if (!month.value) return;
  const requestedMonth = month.value;
  const requestedPage = page.value;
  const sequence = ++loadSequence;
  loading.value = true;
  loadError.value = '';
  try {
    const result = await api.photoAlbum.month(requestedMonth, { page: requestedPage, limit: pageSize });
    if (sequence !== loadSequence || month.value !== requestedMonth || page.value !== requestedPage) return;
    if (!result || result.month !== requestedMonth || !Array.isArray(result.photos) || result.photos.some(item => typeof item?.photo !== 'string' || !item.photo || typeof item.memoryId !== 'string' || !item.memoryId.trim() || !validAlbumDate(item.date) || !item.date.startsWith(`${requestedMonth}-`))) throw new Error('相册数据不完整');
    let rows = result.photos;
    let total = result.total;
    if (result.page == null && result.limit == null) {
      if (total != null && (!Number.isSafeInteger(total) || total < 0 || total !== rows.length)) throw new Error('相册照片数量不完整，请重新加载');
      total = rows.length;
      rows = rows.slice((requestedPage - 1) * pageSize, requestedPage * pageSize);
    } else if (!Number.isSafeInteger(total) || total < 0 || result.page !== requestedPage || result.limit !== pageSize || rows.length > pageSize || rows.length > total) throw new Error('相册分页数据不完整');
    const finalPage = Math.max(1, Math.ceil(total / pageSize));
    if (requestedPage > finalPage) { page.value = finalPage; if (openAt !== 'located') syncAlbumLocation(); return load(openAt, viewerToken); }
    if (rows.length !== Math.min(pageSize, Math.max(0, total - (requestedPage - 1) * pageSize))) throw new Error('相册分页数据不完整');
    data.value = { photos: rows, total };
    loadedPage.value = requestedPage;
    let target = rows.length && ['first', 'last'].includes(openAt) ? (openAt === 'last' ? rows.length - 1 : 0) : null;
    if (openAt === 'located' && locatedTarget) {
      const index = rows.findIndex(item => String(item.memoryId) === locatedTarget.memoryId && item.photoIndex === locatedTarget.photoIndex && item.photo === locatedTarget.photo);
      if (index < 0) { locateNotice.value = '照片位置或内容已发生变化，请重新定位或手动查找。'; locateRetry.value = true; }
      else target = index;
    }
    if (target !== null && viewerToken !== viewerEpoch) { selectedIndex.value = null; returnFocusIndex.value = target; focusAfterLoad = true; }
    else selectedIndex.value = target;
  } catch(e) {
    if (sequence === loadSequence && month.value === requestedMonth) { if (openAt) focusAfterLoad = true; data.value = { photos: [], total: 0 }; selectedIndex.value = null; loadError.value = e?.error || e?.message || '加载饭桌相册失败'; }
  } finally {
    if (sequence === loadSequence) {
      loading.value = false;
      if (focusAfterLoad) { focusAfterLoad = false; await nextTick(); if (sequence === loadSequence) focusPhoto(true); }
    }
  }
};
const clearLocationLink = () => { locateNotice.value = ''; locateRetry.value = false; locatedTarget = null; syncAlbumLocation(); };
const changeMonth = () => { page.value = 1; clearLocationLink(); selectedIndex.value = null; data.value = { photos: [], total: 0 }; load(); };
const refreshAlbum = async () => {
  if (loading.value || selectedIndex.value !== null) return;
  const origin = document.activeElement;
  const hadFocus = origin === refreshButton.value?.$el;
  await load();
  await nextTick();
  const focused = document.activeElement;
  if (hadFocus && (!focused || focused === document.body || focused === origin || !focused.isConnected)) (loadError.value ? retryButton.value : refreshButton.value)?.$el?.focus({ preventScroll: true });
};
const moveMonth = offset => {
  if (loading.value || !canMoveMonth(offset)) return;
  const [year, currentMonth] = month.value.split('-').map(Number);
  const next = year * 12 + currentMonth - 1 + offset;
  month.value = `${String(Math.floor(next / 12)).padStart(4, '0')}-${String(next % 12 + 1).padStart(2, '0')}`;
  changeMonth();
};
const goCurrentMonth = () => {
  refreshCurrentMonth();
  if (loading.value || !validAlbumMonth(currentMonth.value) || month.value === currentMonth.value) return;
  month.value = currentMonth.value; changeMonth();
};
const changePage = next => { if (loading.value || next < 1 || next > lastPage.value) return; page.value = next; clearLocationLink(); selectedIndex.value = null; returnFocusIndex.value = 0; focusAfterLoad = true; load(); };
const jumpToPage = () => {
  if (loading.value || loadError.value) return;
  const text = pageJump.value.trim();
  const target = Number(text);
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(target) || target > lastPage.value) {
    pageJumpError.value = `请输入 1 至 ${lastPage.value} 的页码。`;
    pageJumpInput.value?.focus();
    return;
  }
  pageJumpError.value = '';
  if (target === page.value) { pageJump.value = ''; return; }
  changePage(target);
};
const returnToFirstPage = () => {
  if (loading.value || page.value <= 1) return;
  page.value = 1; clearLocationLink(); selectedIndex.value = null;
  returnFocusIndex.value = 0; focusAfterLoad = true; load();
};
const navigatePhoto = async direction => {
  if (loading.value || selectedIndex.value === null) return;
  const next = selectedIndex.value + direction;
  if (next >= 0 && next < data.value.photos.length) { cancelPhotoRetry(selected.value); selectedIndex.value = next; clearLocationLink(); return; }
  const targetPage = page.value + direction;
  if (targetPage < 1 || targetPage > lastPage.value) return;
  cancelPhotoRetry(selected.value);
  page.value = targetPage;
  clearLocationLink();
  await load(direction < 0 ? 'last' : 'first', viewerEpoch);
};
const jumpToBoundary = async boundary => {
  if (loading.value || selectedIndex.value === null) return;
  const targetPage = boundary === 'first' ? 1 : lastPage.value;
  const targetIndex = boundary === 'first' ? 0 : data.value.photos.length - 1;
  if (targetPage === page.value && selectedIndex.value === targetIndex) return;
  cancelPhotoRetry(selected.value);
  clearLocationLink();
  if (targetPage === page.value) { selectedIndex.value = targetIndex; return; }
  page.value = targetPage;
  syncAlbumLocation();
  await load(boundary, viewerEpoch);
};
const onKey = event => {
  if (!selected.value || loading.value || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const dialog = viewerPreview.value?.closest('.el-dialog');
  const target = event.target instanceof Element ? event.target : null;
  if (!dialog || !target || !dialog.contains(target) || target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="spinbutton"]')) return;
  event.preventDefault();
  const wasPreview = target === viewerPreview.value;
  const epoch = viewerEpoch;
  void navigatePhoto(event.key === 'ArrowLeft' ? -1 : 1).then(async () => {
    if (!wasPreview || !selected.value || epoch !== viewerEpoch) return;
    await nextTick();
    if (!selected.value || epoch !== viewerEpoch) return;
    const active = document.activeElement;
    if (!active || active === document.body || active === target || !active.isConnected) viewerPreview.value?.focus({ preventScroll: true });
  });
};
const photoKey = item => JSON.stringify([item.memoryId, item.photoIndex ?? null, item.photo]);
watch(() => selected.value ? photoKey(selected.value) : '', clearPhotoLink, { flush: 'sync' });
const copyPhotoLocation = async () => {
  const item = selected.value;
  if (!item || copyingPhotoLink.value || loading.value) return;
  const scope = currentSessionScope();
  if (!scope.token || !scope.householdId || !sessionIsCurrent(scope)) { photoLinkNotice.value = '请先确认当前登录和小家，再复制照片位置。'; return; }
  const epoch = viewerEpoch; const key = photoKey(item); const selectedMonth = month.value;
  const source = document.activeElement;
  copyingPhotoLink.value = true; clearPhotoLink(); const copyEpoch = photoLinkEpoch;
  try {
    const query = { month: selectedMonth };
    let precise = false;
    if (/^[a-f\d]{24}$/i.test(item.memoryId) && Number.isSafeInteger(item.photoIndex) && item.photoIndex >= 0 && window.crypto?.subtle && typeof TextEncoder !== 'undefined') {
      try {
        const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.photo));
        const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
        Object.assign(query, { memoryId: item.memoryId, photoIndex: String(item.photoIndex), fingerprint });
        precise = true;
      } catch (_) { /* Fall back to the month when hashing is unavailable. */ }
    }
    if (epoch !== viewerEpoch || copyEpoch !== photoLinkEpoch || !selected.value || photoKey(selected.value) !== key || month.value !== selectedMonth || !sessionIsCurrent(scope)) return;
    const link = new URL(router.resolve({ name: 'photoAlbum', query }).href, window.location.origin).href;
    const description = precise ? '链接用于定位这张照片；如服务器不支持定位，将显示月份相册。' : '当前环境无法生成精确位置，链接将打开该月份相册。';
    try {
      await navigator.clipboard.writeText(link);
      if (epoch === viewerEpoch && copyEpoch === photoLinkEpoch && selected.value && photoKey(selected.value) === key && sessionIsCurrent(scope)) photoLinkNotice.value = `已复制。${description} 对方需登录并切换到相同小家。`;
    } catch (_) {
      if (epoch !== viewerEpoch || copyEpoch !== photoLinkEpoch || !selected.value || photoKey(selected.value) !== key || !sessionIsCurrent(scope)) return;
      manualPhotoLink.value = link;
      photoLinkNotice.value = `无法自动复制，请手动复制。${description} 对方需登录并切换到相同小家。`;
      await nextTick();
      const focused = document.activeElement;
      if (!focused || focused === document.body || focused === source || !focused.isConnected) { photoLinkInput.value?.input?.focus(); photoLinkInput.value?.input?.select(); }
    }
  } finally { copyingPhotoLink.value = false; }
};
const imageFor = item => resolveUploadedImage(item.photo) || placeholder;
const imageVersion = item => `${photoKey(item)}:${photoAttempts.value[photoKey(item)] || 0}`;
const gridImageVersion = item => `${photoKey(item)}:${gridAttempts.value[photoKey(item)] || 0}`;
const cancelPhotoRetry = item => {
  if (!item) return;
  const next = new Set(retryingPhotos.value); next.delete(photoKey(item)); retryingPhotos.value = next;
};
const imageError = event => {
  const image = event.target;
  const key = image?.dataset.photoKey;
  const preview = image?.dataset.photoSurface === 'preview';
  const attempts = preview ? photoAttempts.value : gridAttempts.value;
  if (!image?.isConnected || !key || Number(image.dataset.photoAttempt) !== (attempts[key] || 0)) return;
  handleUploadedImageError(event, placeholder);
  if (image.dataset.placeholder === '1') {
    if (preview) {
      failedPreviews.value = new Set([...failedPreviews.value, key]);
      const next = new Set(retryingPhotos.value); next.delete(key); retryingPhotos.value = next;
    } else failedPhotos.value = new Set([...failedPhotos.value, key]);
  }
};
const imageLoaded = async event => {
  const image = event.target;
  const key = image?.dataset.photoKey;
  const preview = image?.dataset.photoSurface === 'preview';
  const attempts = preview ? photoAttempts.value : gridAttempts.value;
  if (!image?.isConnected || !key || Number(image.dataset.photoAttempt) !== (attempts[key] || 0) || image.dataset.placeholder === '1') return;
  if (!preview) {
    if (failedPhotos.value.has(key)) { const next = new Set(failedPhotos.value); next.delete(key); failedPhotos.value = next; }
    return;
  }
  if (failedPreviews.value.has(key)) {
    const previousFocus = document.activeElement;
    const restoreViewerFocus = !!previousFocus?.closest('.photo-load-alert') && selected.value && photoKey(selected.value) === key;
    const viewerToken = viewerEpoch;
    const wasRetry = retryingPhotos.value.has(key);
    const next = new Set(failedPreviews.value); next.delete(key); failedPreviews.value = next;
    const retries = new Set(retryingPhotos.value); retries.delete(key); retryingPhotos.value = retries;
    if (wasRetry && failedPhotos.value.has(key)) gridAttempts.value = { ...gridAttempts.value, [key]: (gridAttempts.value[key] || 0) + 1 };
    if (restoreViewerFocus) {
      await nextTick();
      if (viewerToken === viewerEpoch && selected.value && photoKey(selected.value) === key && (!document.activeElement || document.activeElement === document.body || document.activeElement === previousFocus || !document.activeElement.isConnected)) viewerPreview.value?.focus();
    }
  }
};
const retryPhoto = item => {
  const key = photoKey(item);
  if (retryingPhotos.value.has(key)) return;
  retryingPhotos.value = new Set([...retryingPhotos.value, key]);
  photoAttempts.value = { ...photoAttempts.value, [key]: (photoAttempts.value[key] || 0) + 1 };
};
const loadLocation = async () => {
  const requestedMonth = route.query.month;
  const hasLocation = ['memoryId', 'photoIndex', 'fingerprint'].some(key => route.query[key] !== undefined);
  cancelPhotoRetry(selected.value);
  locateNotice.value = ''; locateRetry.value = false; locatedTarget = null; viewerEpoch++; selectedIndex.value = null;
  if (!validAlbumMonth(requestedMonth)) {
    refreshCurrentMonth(); month.value = currentMonth.value; page.value = 1; data.value = { photos: [], total: 0 };
    if (requestedMonth !== undefined || hasLocation) locateNotice.value = '相册链接中的月份无效，已打开当前月份。';
    await load(); return;
  }
  const requestedPage = route.query.page;
  const validPage = requestedPage === undefined || (typeof requestedPage === 'string' && /^[1-9]\d*$/.test(requestedPage) && Number.isSafeInteger(Number(requestedPage)) && Number(requestedPage) <= 1000000);
  month.value = requestedMonth; page.value = validPage && requestedPage !== undefined ? Number(requestedPage) : 1; data.value = { photos: [], total: 0 };
  if (!validPage && !hasLocation) locateNotice.value = '相册链接中的页码无效，已打开第一页。';
  if (!hasLocation) { await load(); return; }
  const { memoryId, photoIndex, fingerprint } = route.query;
  if (typeof memoryId !== 'string' || !/^[a-f\d]{24}$/i.test(memoryId) || typeof photoIndex !== 'string' || !/^(0|[1-9]\d*)$/.test(photoIndex) || !Number.isSafeInteger(Number(photoIndex)) || typeof fingerprint !== 'string' || !/^[a-f\d]{64}$/i.test(fingerprint)) {
    locateNotice.value = '照片链接信息不完整，已打开对应月份。'; await load(); return;
  }
  const sequence = ++loadSequence; const viewerToken = viewerEpoch;
  loading.value = true; loadError.value = '';
  try {
    const result = await api.photoAlbum.locate(requestedMonth, { memoryId, photoIndex, fingerprint });
    if (sequence !== loadSequence) return;
    if (result?.supportsPhotoLocate !== true) { locateNotice.value = '当前服务器不支持精确定位，请在本月相册中手动查找。'; await load(); return; }
    if (result.month !== requestedMonth || result.memoryId !== memoryId.toLowerCase() || result.photoIndex !== Number(photoIndex) || result.fingerprint !== fingerprint.toLowerCase() || typeof result.photo !== 'string' || !result.photo || !Number.isSafeInteger(result.position) || result.position < 1 || result.limit !== pageSize || result.page !== Math.ceil(result.position / pageSize)) throw new Error('照片定位信息不完整');
    locatedTarget = { memoryId: result.memoryId, photoIndex: result.photoIndex, photo: result.photo };
    page.value = result.page;
    await load('located', viewerToken);
  } catch (e) {
    if (sequence !== loadSequence) return;
    locateNotice.value = e?.error || e?.message || '无法定位照片，请稍后重试。'; locateRetry.value = true;
    await load();
  } finally { if (sequence === loadSequence) loading.value = false; }
};
watch(() => route.fullPath, () => {
  if (route.name !== 'photoAlbum') return;
  const hasLocation = ['memoryId', 'photoIndex', 'fingerprint'].some(key => route.query[key] !== undefined);
  const matchesCurrent = route.query.month === month.value && (route.query.page === undefined ? page.value === 1 : route.query.page === String(page.value)) && Object.keys(route.query).every(key => key === 'month' || key === 'page');
  if (!initialized || hasLocation || !matchesCurrent) { initialized = true; loadLocation(); }
}, { immediate: true });
onMounted(() => { window.addEventListener('keydown', onKey); window.addEventListener('focus', refreshCurrentMonth); for (const name of ['eatwhat-session-changed', 'eatwhat-session-expired', 'eatwhat-session-adopted', 'eatwhat-session-user-updated']) window.addEventListener(name, clearPhotoLink); document.addEventListener('visibilitychange', refreshCurrentMonth); clockTimer = setInterval(refreshCurrentMonth, 60000); });
onBeforeUnmount(() => { loadSequence++; clearPhotoLink(); window.removeEventListener('keydown', onKey); window.removeEventListener('focus', refreshCurrentMonth); for (const name of ['eatwhat-session-changed', 'eatwhat-session-expired', 'eatwhat-session-adopted', 'eatwhat-session-user-updated']) window.removeEventListener(name, clearPhotoLink); document.removeEventListener('visibilitychange', refreshCurrentMonth); if (clockTimer) clearInterval(clockTimer); });
</script>

<template>
  <div class="album-page" v-loading="loading" element-loading-text="正在加载照片" :aria-busy="loading ? 'true' : 'false'">
    <div class="page-header"><div><span class="eyebrow">TABLE STORIES · 饭桌故事</span><h1>饭桌相册</h1><p>把饭后回忆里的照片按月份收起来。</p><span v-if="!loading && !loadError" class="photo-count">{{ month }} · {{ data.total }} 张照片</span></div><div class="month-actions"><el-button ref="previousMonthButton" :disabled="loading || !canMoveMonth(-1)" aria-label="上个月" @click="moveMonth(-1)">上个月</el-button><el-date-picker v-model="month" type="month" value-format="YYYY-MM" :clearable="false" :disabled="loading" :disabled-date="disabledMonth" aria-label="选择相册月份" @change="changeMonth" /><el-button :disabled="loading || !validAlbumMonth(currentMonth) || month === currentMonth" @click="goCurrentMonth">回到本月</el-button><el-button :disabled="loading || !canMoveMonth(1)" aria-label="下个月" @click="moveMonth(1)">下个月</el-button></div></div>
    <div class="album-refresh"><el-button ref="refreshButton" :disabled="loading" @click="refreshAlbum">刷新当前相册</el-button><span>重新读取所选月份和页码，不会修改照片。</span></div>
    <p class="sr-only" role="status" aria-atomic="true">{{ loading ? '正在加载相册' : loadError ? '相册加载失败' : `${month}，共 ${data.total} 张照片，第 ${loadedPage} / ${lastPage} 页` }}</p>
    <nav v-if="!loading && month" class="related-period" aria-label="查看相册月份的其他内容"><router-link :to="{ name: 'memories', query: { month } }">查看 {{ month }} 回忆 →</router-link><router-link v-if="reviewMonth" :to="{ name: 'review', query: { month: reviewMonth } }">查看 {{ reviewMonth }} 饭桌回顾 →</router-link><span v-else>饭桌回顾支持 2000 至 2100 年。</span></nav>
    <el-alert v-if="locateNotice" type="warning" :closable="false" show-icon :title="locateNotice"><el-button v-if="locateRetry" link type="primary" :loading="loading" @click="loadLocation">重新定位</el-button></el-alert>
    <el-alert v-if="loadError" type="error" :closable="false" show-icon :title="`相册暂时无法加载：${loadError}`"><el-button ref="retryButton" link type="primary" @click="load()">重新加载</el-button><el-button v-if="page > 1" link type="primary" @click="returnToFirstPage">返回第一页</el-button></el-alert>
    <el-empty v-else-if="!loading && !data.photos.length" description="这个月还没有饭桌照片"><p class="album-empty-hint">照片来自饭后回忆，可在回忆中添加或补充照片。</p><router-link class="album-empty-link" :to="{ name: 'memories', query: { month } }">前往 {{ month }} 回忆 →</router-link></el-empty>
<template v-else-if="!loading"><p class="page-range">{{ visibleRange }} · 按相册顺序浏览</p><div ref="photoGrid" class="album-grid"><button v-for="(item, index) in data.photos" :key="`${item.memoryId}-${item.photoIndex ?? index}-${item.photo}`" class="photo-card" type="button" :aria-label="`查看${item.date} ${item.title || '饭桌照片'}，第 ${(page - 1) * pageSize + index + 1} 张${failedPhotos.has(photoKey(item)) ? '，照片暂不可用' : ''}`" @click="openPhoto(index)"><img loading="lazy" decoding="async" :key="gridImageVersion(item)" data-photo-surface="grid" :data-photo-key="photoKey(item)" :data-photo-attempt="gridAttempts[photoKey(item)] || 0" :src="imageFor(item)" :alt="item.title || item.date" @load="imageLoaded" @error="imageError" /><strong class="photo-title" :title="item.title || '饭桌回忆'">{{ item.title || '饭桌回忆' }}</strong><span>{{ item.date }} · {{ mealTypeText[item.mealType] || '一餐' }}</span><span v-if="failedPhotos.has(photoKey(item))" class="photo-error">照片暂不可用</span></button></div><nav v-if="data.total > pageSize" class="pagination" aria-label="相册分页"><el-button :disabled="loading || page <= 1" @click="changePage(page - 1)">上一页</el-button><span aria-live="polite" aria-atomic="true">第 {{ page }} / {{ lastPage }} 页</span><el-button :disabled="loading || page >= lastPage" @click="changePage(page + 1)">下一页</el-button><form v-if="lastPage > 2" class="album-page-jump" @submit.prevent="jumpToPage"><label for="album-page-number">跳至</label><input id="album-page-number" ref="pageJumpInput" v-model="pageJump" type="text" inputmode="numeric" autocomplete="off" maxlength="8" :aria-invalid="pageJumpError ? 'true' : undefined" :aria-describedby="pageJumpError ? 'album-page-error' : undefined" @input="pageJumpError = ''" /><span>页</span><button type="submit">跳转</button><span v-if="pageJumpError" id="album-page-error" class="album-page-error" role="alert">{{ pageJumpError }}</span></form></nav></template>
    <el-dialog :model-value="!!selected" title="饭桌回忆" width="min(680px, 92vw)" @update:model-value="val => { if (!val) closeViewer() }" @close="closeViewer" @close-auto-focus="schedulePhotoFocus"><template v-if="selected"><img ref="viewerPreview" :key="imageVersion(selected)" data-photo-surface="preview" :data-photo-key="photoKey(selected)" :data-photo-attempt="photoAttempts[photoKey(selected)] || 0" class="preview" tabindex="-1" :src="imageFor(selected)" :alt="selected.title || '饭桌照片'" @load="imageLoaded" @error="imageError" /><el-alert v-if="failedPreviews.has(photoKey(selected))" class="photo-load-alert" type="warning" :closable="false" show-icon :title="retryingPhotos.has(photoKey(selected)) ? '正在重试这张照片，回忆记录仍然保留。' : '照片暂时无法加载，回忆记录仍然保留。'"><el-button link type="primary" :aria-disabled="retryingPhotos.has(photoKey(selected))" @click="retryPhoto(selected)">{{ retryingPhotos.has(photoKey(selected)) ? '正在重试…' : '重试这张照片' }}</el-button></el-alert><div class="viewer-nav"><el-button :disabled="loading || photoPosition <= 1" aria-label="上一张照片" @click="navigatePhoto(-1)">上一张</el-button><span aria-live="polite">{{ photoPosition }} / {{ data.total }}</span><el-button :disabled="loading || photoPosition >= data.total" aria-label="下一张照片" @click="navigatePhoto(1)">下一张</el-button></div><div class="viewer-shortcuts"><el-button :disabled="loading || photoPosition <= 1" @click="jumpToBoundary('first')">第一张</el-button><span>也可使用键盘 ← → 切换照片</span><el-button :disabled="loading || photoPosition >= data.total" @click="jumpToBoundary('last')">最后一张</el-button></div><div class="photo-link-tools"><el-button :loading="copyingPhotoLink" :disabled="loading" @click="copyPhotoLocation">复制照片位置</el-button><p v-if="photoLinkNotice" role="status">{{ photoLinkNotice }}</p><el-input v-if="manualPhotoLink" ref="photoLinkInput" :model-value="manualPhotoLink" readonly aria-label="手动复制照片位置" @focus="$event.target.select()" /></div><h3>{{ selected.title || selected.date }}</h3><p>{{ selected.date }} · {{ mealTypeText[selected.mealType] || '一餐' }} · {{ selected.mood || '日常心情' }}</p><div class="meal-tags"><el-tag v-for="(meal, index) in (Array.isArray(selected.meals) ? selected.meals : [])" :key="meal?._id || meal?.id || index" class="album-meal-tag"><router-link v-if="linkedMealId(meal)" class="album-meal-link" :to="{ name: 'MealDetail', params: { id: linkedMealId(meal) } }" target="_blank" rel="noopener noreferrer" :aria-label="`在新标签页查看${meal.name}菜谱`">{{ meal.name }}</router-link><span v-else>{{ meal?.name || '菜品不可用' }}</span></el-tag></div><p class="note">{{ selected.note }}</p><el-rate :model-value="selected.rating || 0" disabled /><div class="memory-link"><router-link :to="{ name: 'memories', query: { edit: selected.memoryId, month } }">编辑这条饭后回忆 →</router-link></div></template></el-dialog>
  </div>
</template>

<style scoped>
.pagination { flex-wrap: wrap; }
.album-page-jump { display: inline-flex; align-items: center; flex-wrap: wrap; justify-content: center; gap: 6px; color: var(--text-primary); font-size: 13px; }
.album-page-jump input { width: 72px; min-height: 44px; box-sizing: border-box; padding: 8px; border: 1px solid var(--border-color); border-radius: 10px; background: var(--bg-primary); color: var(--text-primary); font: inherit; }
.album-page-jump button { min-height: 44px; padding: 8px 12px; border: 1px solid var(--border-color); border-radius: 10px; background: var(--bg-primary); color: var(--text-primary); font: inherit; font-weight: 700; cursor: pointer; }
.album-page-jump input:focus-visible, .album-page-jump button:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.album-page-error { flex-basis: 100%; color: var(--text-primary); font-weight: 700; text-align: center; }
.photo-link-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; margin: 12px 0; color: var(--text-primary); }
.photo-link-tools .el-button { min-height: 44px; margin: 0; }
.photo-link-tools p { flex: 1 1 220px; margin: 0; font-size: 13px; line-height: 1.6; }
.photo-link-tools :deep(.el-input) { flex-basis: 100%; }
.album-meal-tag { max-width: 100%; height: auto; white-space: normal; padding: 0 8px; color: var(--text-primary); background: var(--bg-secondary); border-color: var(--border-color); }
.album-meal-link { display: inline-flex; align-items: center; min-height: 44px; max-width: 100%; color: inherit; text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
.album-meal-link:focus-visible { outline: 3px solid var(--text-primary); outline-offset: 2px; }
.album-page{--album-accent-ink:color-mix(in srgb,var(--secondary-color) 45%,#33211a);display:flex;flex-direction:column;gap:18px}.page-header{display:flex;align-items:center;justify-content:space-between;gap:16px;background:var(--bg-primary);border:1px solid var(--border-color);border-radius:26px;padding:clamp(22px,3vw,36px);box-shadow:0 12px 28px var(--shadow-color)}h1,h3{margin:0;color:var(--text-primary)}h1{margin-top:8px;font-family:Georgia,'Songti SC',serif;font-size:clamp(26px,3vw,36px)}.eyebrow{color:var(--album-accent-ink);font-size:11px;letter-spacing:.14em;font-weight:800}.page-header p,.note{color:var(--text-secondary)}.photo-count{display:inline-block;color:var(--text-secondary);font-size:13px;border:1px solid var(--border-light);border-radius:999px;padding:5px 10px}.month-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.month-actions .el-button{margin:0}.album-grid{columns:4 220px;column-gap:14px}.photo-card{break-inside:avoid;width:100%;margin:0 0 14px;padding:10px;border:1px solid var(--border-light);border-radius:18px;background:var(--bg-primary);box-shadow:0 10px 28px var(--shadow-color);cursor:pointer;text-align:left;color:var(--text-primary);transition:transform .2s ease,box-shadow .2s ease}.photo-card:hover{transform:translateY(-2px) scale(1.01)}.photo-card:focus-visible{outline:2px solid var(--secondary-color);outline-offset:3px}.photo-card img{width:100%;border-radius:14px;display:block;margin-bottom:8px;min-height:100px;object-fit:cover;background:var(--bg-secondary)}.photo-card span{font-size:13px;color:var(--text-secondary)}.preview{width:100%;max-height:420px;object-fit:contain;border-radius:16px;background:var(--bg-secondary)}.meal-tags{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.note{white-space:pre-wrap;overflow-wrap:anywhere}.memory-link{margin-top:14px}.memory-link a{color:var(--secondary-color);font-weight:700}.pagination,.viewer-nav{display:flex;align-items:center;justify-content:center;gap:12px;color:var(--text-secondary);font-size:13px}.viewer-nav{margin:12px 0}.pagination .el-button,.viewer-nav .el-button{margin:0}:global(html.dark .album-page){--album-accent-ink:var(--secondary-color)}@media(max-width:700px){.page-header{flex-direction:column;align-items:stretch}.album-grid{columns:2 150px}.month-actions .el-button,.pagination .el-button,.viewer-nav .el-button{min-height:44px}}
.memory-link a { color: var(--text-primary); text-decoration: underline; text-underline-offset: 3px; }
.related-period { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 18px; padding: 6px 18px; border: 1px solid var(--border-color); border-radius: 16px; background: var(--bg-primary); }
.related-period a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text-primary); font-size: 13px; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
.related-period a:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.album-empty-hint { margin: 0 0 8px; color: var(--text-primary); font-size: 13px; line-height: 1.6; }
.album-refresh { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; color: var(--text-primary); font-size: 13px; }
.album-refresh .el-button { min-height: 44px; margin: 0; }
.album-empty-link { display: inline-flex; min-height: 44px; align-items: center; color: var(--text-primary); font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
.album-empty-link:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 3px; }
.related-period span { color: var(--text-primary); font-size: 13px; line-height: 1.5; }
.album-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; columns: auto; }
.page-range { margin: 0; color: var(--text-primary); font-size: 13px; line-height: 1.5; }
.photo-card { margin: 0; min-width: 0; }
.photo-title { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; color: var(--text-primary); font-size: 14px; line-height: 1.4; margin-bottom: 4px; }
.album-page :deep(.el-dialog__body h3) { overflow-wrap: anywhere; }
.photo-card .photo-error { display: block; margin-top: 5px; color: var(--text-primary); font-weight: 700; }
.photo-load-alert { margin-top: 12px; }
.viewer-shortcuts { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 4px 12px; margin: 0 0 16px; color: var(--text-primary); font-size: 12px; }
.viewer-shortcuts .el-button { min-height: 44px; margin: 0; }
.viewer-shortcuts span { text-align: center; }
.photo-card img { aspect-ratio: 4 / 3; height: auto; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
@media (max-width: 1000px) { .album-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 700px) { .album-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
