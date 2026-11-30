<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { useScheduleStore } from '../stores/schedule';
import api from '../services/api';
import { ElMessage, ElMessageBox } from 'element-plus';
import { format, addMonths, subMonths, getYear, getMonth, startOfMonth, endOfMonth, eachDayOfInterval, getDay } from 'date-fns';
import { resolveUploadedImage } from '@/utils/uploadedImage.mjs';
import { useDraftGuard } from '@/composables/useDraftGuard';
import { validWeekLink } from '@/utils/weekLink.mjs';
import { ArrowLeft, ArrowRight, Edit, Delete, Plus, Sunrise, Sunny, Sunset } from '@element-plus/icons-vue';

const router = useRouter();
const route = useRoute();
const scheduleStore = useScheduleStore();

const parseLocation = query => {
  const { date, month } = query;
  if ((date !== undefined && month !== undefined) || (date !== undefined && !validWeekLink(date)) || (month !== undefined && (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month) || !validWeekLink(`${month}-01`)))) return { invalid: true };
  const value = date || (month ? `${month}-01` : '');
  if (!value) return { date: new Date(), target: '' };
  const [year, partMonth, day] = value.split('-').map(Number);
  if (year < 2000 || year > 2100) return { invalid: true };
  return { date: new Date(year, partMonth - 1, day), target: date || '' };
};
const initialLocation = parseLocation(route.query);
const targetedDate = ref(initialLocation.target || '');
const invalidDateLink = ref(!!initialLocation.invalid);
const currentDate = ref(initialLocation.date || new Date());
const todayKey = ref(format(new Date(), 'yyyy-MM-dd'));
let todayTimer = null;
const refreshToday = () => { todayKey.value = format(new Date(), 'yyyy-MM-dd'); };
const isLoading = ref(false);
const loadError = ref('');
const deleting = ref(false);
const checkingDelete = ref(false);
const confirmingReview = ref(false);
const deleteIssue = ref(null);
const blocked = computed(() => deleting.value || checkingDelete.value || confirmingReview.value || !!deleteIssue.value);
const noDraft = ref(false);
useDraftGuard({ dirty: noDraft, busy: computed(() => deleting.value || checkingDelete.value || confirmingReview.value), uncertain: computed(() => !!deleteIssue.value), label: '日历删除' });
let active = true;
const meals = ref([]);
const partnerWishlist = ref([]);
const arrangingWish = ref('');
const nameLoading = ref(false);
const nameWarning = ref('');
const wishlistError = ref('');
const wishlistLoading = ref(false);
let monthSequence = 0;
let nameSequence = 0;

// 记录是否需要在加载完成后滚动到今天
const shouldScrollToToday = ref(false);

// 计算头部偏移（移动端吸顶导航 + 应用头部）
const getHeaderOffset = () => {
  let offset = 0;
  const appHeader = document.querySelector('.app-header');
  if (appHeader) offset += appHeader.getBoundingClientRect().height;
  const mobileNav = document.querySelector('.mobile-month-nav');
  if (mobileNav) offset += mobileNav.getBoundingClientRect().height;
  return Math.max(offset, 60); // 至少预留60px
};

// 星期几标签
const weekDays = ['日', '一', '二', '三', '四', '五', '六'];

// 餐食类型
const mealTypes = [
  { key: 'breakfast', label: '早餐', icon: Sunrise, color: '#e6a84f', symbol: '早' },
  { key: 'lunch', label: '午餐', icon: Sunny, color: '#d86f63', symbol: '午' },
  { key: 'dinner', label: '晚餐', icon: Sunset, color: '#a76783', symbol: '晚' }
];

const isTodayDate = (date) => date && format(date, 'yyyy-MM-dd') === todayKey.value;

const hasPlannedMeals = (date) => {
  const schedule = getDateSchedule(date);
  return mealTypes.some(type => schedule?.meals?.[type.key]?.length);
};

// 当前视图的月份和年份
const currentMonthText = computed(() => {
  return format(currentDate.value, 'yyyy年MM月');
});

// 计算当前月日历中需要显示的日期
const calendarDays = computed(() => {
  const firstDay = startOfMonth(currentDate.value);
  const lastDay = endOfMonth(currentDate.value);
  
  // 获取当月的所有天
  const days = eachDayOfInterval({ start: firstDay, end: lastDay });
  
  // 填充月初空白
  const startDayOfWeek = getDay(firstDay); // 0 for Sunday, 1 for Monday, etc.
  const prefixDays = Array(startDayOfWeek).fill(null);
  
  // 返回完整日历天数组
  return [...prefixDays, ...days];
});

// 根据日期获取当日安排
const getDateSchedule = (date) => {
  if (!date) return null;
  const formattedDate = format(date, 'yyyy-MM-dd');
  return scheduleStore.getScheduleByDate(formattedDate);
};
const mobileJumpPlannedOnly = ref(false);
const plannedSlotCount = date => {
  const schedule = getDateSchedule(date);
  return mealTypes.filter(type => schedule?.meals?.[type.key]?.length).length;
};
const mobileJumpDates = computed(() => calendarDays.value.filter(day => day && (!mobileJumpPlannedOnly.value || plannedSlotCount(day) > 0)));
const monthSummary = computed(() => calendarDays.value.reduce((summary, date) => {
  if (!date) return summary;
  const schedule = getDateSchedule(date);
  const slots = mealTypes.filter(type => schedule?.meals?.[type.key]?.length).length;
  if (slots) summary.days++;
  summary.slots += slots;
  return summary;
}, { days: 0, slots: 0 }));

// 获取该月所有日期的安排
const loadPartnerWishlist = async (sequence = monthSequence) => {
  if (wishlistLoading.value || !active || sequence !== monthSequence) return;
  wishlistLoading.value = true;
  try {
    const items = await api.wishlist.list({ status: 'open' });
    if (!active || sequence !== monthSequence) return;
    if (!Array.isArray(items) || items.some(item => !item || typeof item.partnerSignal !== 'boolean')) throw new Error('想吃提醒数据不完整或服务器不支持家庭提醒');
    partnerWishlist.value = items.filter(item => item.partnerSignal).slice(0, 3);
    wishlistError.value = '';
  } catch (error) { if (active && sequence === monthSequence) { partnerWishlist.value = []; wishlistError.value = error?.message === '想吃提醒数据不完整或服务器不支持家庭提醒' ? error.message : '暂时无法读取想吃提醒'; } }
  finally { if (active && sequence === monthSequence) wishlistLoading.value = false; }
};
const wishlistMealId = item => item?.mealId && typeof item.mealId === 'object' && !item.mealId.archived ? item.mealId._id || item.mealId.id : '';
const wishlistNeedsRecipe = item => item?.mealId?.archived ? '菜品已移入回收站' : item?.mealLinkStatus === 'unavailable' ? '关联菜品不可用' : item?.mealLinkStatus === 'unlinked' ? '尚未关联菜品' : '请先核对关联菜品';
const arrangeWishlistDinner = async (item) => {
  if (arrangingWish.value || blocked.value || isLoading.value || loadError.value) return;
  const id = wishlistMealId(item);
  if (!id || !item?._id) return ElMessage.warning('请先在想吃清单中核对关联菜品');
  const wishId = String(item._id);
  const shownDate = format(new Date(), 'yyyy-MM-dd');
  const sequence = monthSequence;
  arrangingWish.value = wishId;
  try {
    const fresh = await api.wishlist.get(wishId);
    if (!active || sequence !== monthSequence) return;
    if (!fresh || String(fresh._id || fresh.id || '') !== wishId || typeof fresh.title !== 'string' || typeof fresh.partnerSignal !== 'boolean' || !['open', 'planned', 'done'].includes(fresh.status)) throw new Error('想吃信息不完整');
    const shown = partnerWishlist.value.find(wish => String(wish?._id || '') === wishId);
    if (!shown || shown !== item) return ElMessage.warning('提醒已刷新，请重新核对后再安排');
    if (fresh.status !== 'open' || fresh.partnerSignal === false) {
      partnerWishlist.value = partnerWishlist.value.filter(wish => wish !== item);
      return ElMessage.warning('这条想吃已变化，不再是待安排的家人提醒');
    }
    partnerWishlist.value = partnerWishlist.value.map(wish => wish === item ? fresh : wish);
    const nextId = wishlistMealId(fresh);
    if (format(new Date(), 'yyyy-MM-dd') !== shownDate || String(nextId || '') !== String(id) || fresh.title !== item.title) return ElMessage.warning('日期或想吃内容已变化，请核对更新后的提醒再安排');
    return router.push({ name: 'MealSelection', query: { date: shownDate, mealType: 'dinner', suggestedMealId: id, wishlistId: wishId } });
  } catch (_) {
    if (active && sequence === monthSequence) ElMessage.warning('无法核对最新的想吃内容，请重试或到想吃清单查看');
  } finally { arrangingWish.value = ''; }
};
const validateMonth = (rows, year, month) => {
  if (!Array.isArray(rows)) throw new Error('月度安排数据不完整');
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const lastDay = new Date(year, month, 0).getDate();
  const dates = new Set();
  for (const day of rows) {
    const match = typeof day?.date === 'string' && day.date.startsWith(prefix) && /^\d{4}-\d{2}-(\d{2})$/.exec(day.date);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > lastDay || dates.has(day.date) || !day.meals ||
        !mealTypes.every(type => Array.isArray(day.meals[type.key]) && day.meals[type.key].every(item => item && (typeof item === 'object' || (typeof item === 'string' && item.trim())))) ||
        (day.scheduleExists === false && mealTypes.some(type => day.meals[type.key].length))) throw new Error('月度安排日期或餐次不完整');
    dates.add(day.date);
  }
  return rows;
};
const resolveMealNames = async rows => {
  const sequence = ++nameSequence;
  const known = new Map(); const pending = new Set(); let missing = false;
  for (const day of rows) for (const type of mealTypes) for (const item of day.meals[type.key]) {
    const meal = item && typeof item === 'object' && 'meal' in item ? item.meal : item;
    const id = typeof meal === 'string' ? meal : meal?._id || meal?.id;
    if (!id) { missing = true; continue; }
    if (typeof meal === 'object' && typeof meal.name === 'string' && meal.name.trim()) known.set(String(id), meal);
    else pending.add(String(id));
  }
  const ids = [...pending].filter(id => !known.has(id));
  meals.value = [...known.values()];
  nameWarning.value = '';
  nameLoading.value = ids.length > 0;
  for (let offset = 0; offset < ids.length; offset += 6) {
    const batch = ids.slice(offset, offset + 6);
    const results = await Promise.allSettled(batch.map(id => api.meal.getMealById(id, { suppressErrorToast: true })));
    if (!active || sequence !== nameSequence) return;
    results.forEach((result, index) => {
      const meal = result.status === 'fulfilled' ? result.value : null;
      if (meal && String(meal._id || meal.id || '') === batch[index] && typeof meal.name === 'string' && meal.name.trim()) known.set(batch[index], meal);
      else missing = true;
    });
    meals.value = [...known.values()];
  }
  if (active && sequence === nameSequence) {
    nameLoading.value = false;
    nameWarning.value = missing ? '部分菜品已不可用或名称暂时无法读取，原有排餐不会因此改变。' : '';
  }
};
const fetchMonthSchedules = async (scrollTarget = true) => {
  const sequence = ++monthSequence;
  nameSequence++;
  isLoading.value = true;
  loadError.value = '';
  nameLoading.value = false; nameWarning.value = ''; meals.value = [];
  wishlistError.value = ''; wishlistLoading.value = false;
  partnerWishlist.value = [];
  
  try {
    const year = getYear(currentDate.value);
    const month = getMonth(currentDate.value) + 1; // date-fns的月份是0-11
    const rows = validateMonth(await api.schedule.getSchedulesByMonth(year, month), year, month);
    if (!active || sequence !== monthSequence) return;
    scheduleStore.schedules = rows;
    void resolveMealNames(rows);
    void loadPartnerWishlist(sequence);
  } catch (error) {
    if (active && sequence === monthSequence) loadError.value = error?.error || error?.message || '获取月度安排失败';
  } finally {
    if (active && sequence === monthSequence) { isLoading.value = false; await nextTick(); if (active && sequence === monthSequence && !loadError.value && scrollTarget) scrollToTarget(); }
  }
};
const refreshMonth = () => { if (!isLoading.value && !blocked.value && !arrangingWish.value) void fetchMonthSchedules(false); };

// 新增：处理编辑日程的函数
const handleEditSchedule = (date, mealType) => {
  if (blocked.value || isLoading.value || loadError.value) return;
  const formattedDate = format(date, 'yyyy-MM-dd');
  const currentMealIds = scheduleStore.getMealIdsByDateAndType(formattedDate, mealType);
  
  router.push({
    name: 'MealSelection',
    query: {
      date: formattedDate,
      mealType: mealType,
      currentMealIds: currentMealIds.join(',')
    }
  });
};

// 跳转到菜品选择页面
const navigateToMealSelection = (date, type) => {
  if (blocked.value || isLoading.value || loadError.value) return;
  const formattedDate = format(date, 'yyyy-MM-dd');
  router.push({
    name: 'MealSelection',
    query: { 
      date: formattedDate,
      mealType: type
    }
  });
};

// 切换月份
const canChangeMonth = delta => {
  const index = getYear(currentDate.value) * 12 + getMonth(currentDate.value) + delta;
  return index >= 2000 * 12 && index <= 2100 * 12 + 11;
};
const changeMonth = (delta) => {
  if (isLoading.value || blocked.value || !canChangeMonth(delta)) return;
  shouldScrollToToday.value = false;
  targetedDate.value = '';
  invalidDateLink.value = false;
  currentDate.value = delta > 0 
    ? addMonths(currentDate.value, 1)
    : subMonths(currentDate.value, 1);
  syncCalendarMonth();
};
const syncCalendarMonth = () => { const month = format(currentDate.value, 'yyyy-MM'); if (route.name === 'calendar' && (route.query.month !== month || route.query.date !== undefined)) void router.replace({ name: 'calendar', query: { month } }); };
const chooseMonth = event => {
  const input = event.target;
  const value = input.value;
  const reset = () => { input.value = format(currentDate.value, 'yyyy-MM'); };
  if (isLoading.value || blocked.value || arrangingWish.value) return reset();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value < '2000-01' || value > '2100-12') {
    reset();
    ElMessage.warning('请选择 2000 年 1 月至 2100 年 12 月之间的月份');
    return;
  }
  if (value === format(currentDate.value, 'yyyy-MM')) return;
  const [year, month] = value.split('-').map(Number);
  shouldScrollToToday.value = false;
  targetedDate.value = '';
  invalidDateLink.value = false;
  currentDate.value = new Date(year, month - 1, 1);
  syncCalendarMonth();
};

// 工具：滚动到元素（窗口或容器）
const scrollElementIntoView = (el, options = {}) => {
  const headerOffset = getHeaderOffset();
  const { containerSelector = null } = options;
  if (!el) return;
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';

  if (containerSelector) {
    const container = document.querySelector(containerSelector);
    if (container) {
      const elTop = el.offsetTop;
      const top = elTop - headerOffset;
      container.scroll({ top: Math.max(top, 0), behavior });
      return;
    }
  }

  const y = el.getBoundingClientRect().top + window.scrollY - headerOffset;
  window.scrollTo({ top: Math.max(y, 0), behavior });
};
const scrollToTarget = () => {
  if (!targetedDate.value) return;
  const target = [...document.querySelectorAll('.calendar-page .target-date')].find(element => element.getClientRects().length);
  if (target) scrollElementIntoView(target, { containerSelector: target.classList.contains('date-cell') ? '.calendar-grid' : null });
};
const jumpToDate = event => {
  const date = event.target.value;
  event.target.value = '';
  if (isLoading.value || blocked.value || loadError.value || !calendarDays.value.some(day => day && format(day, 'yyyy-MM-dd') === date)) return;
  if (date === targetedDate.value) scrollToTarget();
  else void router.replace({ name: 'calendar', query: { date } });
};

// Only complete a still-current request after the month has loaded.
const scrollToToday = () => {
  if (!active || !shouldScrollToToday.value || isLoading.value) return;
  shouldScrollToToday.value = false;
  if (loadError.value) return;
  const mobileToday = document.querySelector('.mobile-date-card.today');
  if (mobileToday?.getClientRects().length) {
    scrollElementIntoView(mobileToday);
    return;
  }
  const desktopToday = document.querySelector('.calendar-body .date-cell.today');
  if (desktopToday?.getClientRects().length) {
    scrollElementIntoView(desktopToday, { containerSelector: '.calendar-grid' });
    return;
  }
};

// 切换到今天
const goToToday = async () => {
  refreshToday();
  shouldScrollToToday.value = true;
  targetedDate.value = '';
  invalidDateLink.value = false;
  currentDate.value = new Date();
  syncCalendarMonth();
  await nextTick();
  scrollToToday();
};

// 当加载状态从 true -> false 时，如果需要则滚动
watch(
  () => isLoading.value,
  async (newVal, oldVal) => {
    if (oldVal === true && newVal === false && shouldScrollToToday.value) {
      await nextTick();
      scrollToToday();
    }
  }
);

// 根据菜品ID查找菜品信息
const findMealById = (id) => {
  if (typeof id === 'object' && id !== null) {
    if (id.meal !== undefined) {
      const m = id.meal;
      if (m && typeof m === 'object' && m.name) return m;
      const mId = (m && typeof m === 'object') ? (m._id || m.id) : m;
      return meals.value.find(meal => String(meal._id || meal.id) === String(mId)) || { name: '菜品不可用' };
    }

    if (id && typeof id === 'object' && id.name) return id;

    const rawId = id._id || id.id;
    if (rawId) {
      return meals.value.find(meal => String(meal._id || meal.id) === String(rawId)) || { name: '菜品不可用' };
    }

    return { name: '菜品不可用' };
  }
  return meals.value.find(meal => String(meal._id || meal.id) === String(id)) || { name: '菜品不可用' };
};
const calendarRecipeId = item => {
  const meal = findMealById(item);
  const id = meal?._id || meal?.id;
  return typeof id === 'string' && /^[a-z\d_-]{1,128}$/i.test(id) && typeof meal.name === 'string' && meal.name.trim() ? id : '';
};

const getAddedBy = (item) => {
  if (item && typeof item === 'object') {
    return item.addedBy || null;
  }
  return null;
};

const getAddedByInitial = (item) => {
  const u = getAddedBy(item);
  if (!u) return '';
  const name = (u.displayName || u.username || '').trim();
  return name ? name.slice(0, 1).toUpperCase() : '';
};

const getAddedByLabel = (item) => {
  const u = getAddedBy(item);
  const name = (u?.displayName || u?.username || '').trim();
  return name ? `由${name}添加` : '添加者未知';
};

// 删除餐食安排
const handleDeleteSchedule = async (date, mealType) => {
  if (blocked.value || isLoading.value || loadError.value) return;
  const snapshot = getDateSchedule(date);
  if (!snapshot?.meals?.[mealType]?.length) return;
  if (snapshot.scheduleExists !== true || typeof snapshot.scheduleVersion !== 'string' || !Number.isFinite(Date.parse(snapshot.scheduleVersion))) {
    return ElMessage.warning('服务器未提供有效的安排版本，暂时无法安全删除，请刷新后重试');
  }
  deleting.value = true;
  try {
    const formattedDate = format(date, 'yyyy-MM-dd');
    const hasUnavailable = snapshot.meals[mealType].some(item => item && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, 'meal') && item.meal === null);
    const result = await ElMessageBox.confirm(
      `确定删除 ${formattedDate} 的${mealTypes.find(m => m.key === mealType).label}安排吗？${hasUnavailable ? '此操作会清除该餐次的全部菜品，包括不可用记录。' : ''}`,
      '删除确认',
      {
        confirmButtonText: '确认',
        cancelButtonText: '取消',
        type: 'warning'
      }
    );
    
    if (result === 'confirm') {
      await scheduleStore.deleteMeal(formattedDate, mealType, { expectedVersion: snapshot.scheduleVersion });
    }
  } catch (error) {
    // 用户取消删除操作或其他错误
    if (error === 'cancel' || error === 'close') return;
    if ((error?.code === 'SESSION_CHANGED' || error?.code === 'SESSION_EXPIRED') && !error.requestSent) return ElMessage.warning(error.error || '登录状态已变化，删除请求未发送');
    if (error?.code === 'HOUSEHOLD_SCOPE_UNVERIFIED' || error?.code === 'HOUSEHOLD_SCOPE_CHANGED') return ElMessage.warning(error.error || '家庭状态已变化，删除请求未发送');
    deleteIssue.value = { date: format(date, 'yyyy-MM-dd'), type: mealType, conflict: error?.code === 'SCHEDULE_CONFLICT', checked: false, error: '', count: null };
  } finally { deleting.value = false; }
};
const checkDeleteIssue = async () => {
  const issue = deleteIssue.value;
  if (!issue || checkingDelete.value || deleting.value) return;
  checkingDelete.value = true;
  issue.checked = false; issue.error = '';
  try {
    const result = await api.schedule.getScheduleByDate(issue.date);
    if (!active || deleteIssue.value !== issue) return;
    if (!result || result.date !== issue.date || typeof result.scheduleExists !== 'boolean' || !result.meals ||
        !mealTypes.every(type => Array.isArray(result.meals[type.key])) ||
        (result.scheduleExists ? typeof result.scheduleVersion !== 'string' || !Number.isFinite(Date.parse(result.scheduleVersion)) : result.scheduleVersion !== null || mealTypes.some(type => result.meals[type.key].length))) throw new Error('最新安排或版本不完整');
    const index = scheduleStore.schedules.findIndex(day => day.date === issue.date);
    if (index >= 0) scheduleStore.schedules[index] = result;
    else scheduleStore.schedules.push(result);
    void resolveMealNames(scheduleStore.schedules);
    issue.count = result.meals[issue.type].length;
    issue.checked = true;
  } catch (error) { if (active && deleteIssue.value === issue) issue.error = error?.error || error?.message || '无法读取最新安排'; }
  finally { checkingDelete.value = false; }
};
const finishDeleteReview = async () => {
  if (!deleteIssue.value?.checked || checkingDelete.value || confirmingReview.value) return;
  confirmingReview.value = true;
  try {
    await ElMessageBox.confirm('核对结果只代表读取时的状态；先前请求仍可能稍后完成。继续不会自动重试删除，请自行确认后再操作。', '结束核对？', { type: 'warning', confirmButtonText: '已核对，继续', cancelButtonText: '继续核对' });
    deleteIssue.value = null;
  } catch (_) {} finally { confirmingReview.value = false; }
};

// 监听当前日期变化，切换月份时获取该月安排
watch(
  () => [getYear(currentDate.value), getMonth(currentDate.value)],
  () => {
    fetchMonthSchedules();
  }
);

onBeforeRouteUpdate(to => {
  if (to.name !== 'calendar') return true;
  const location = parseLocation(to.query);
  if (location.invalid) { ElMessage.warning('日历链接中的日期无效'); return false; }
  if (format(location.date, 'yyyy-MM') === format(currentDate.value, 'yyyy-MM') && location.target === targetedDate.value) return true;
  if (blocked.value || isLoading.value) { ElMessage.warning('请先完成当前操作或核对删除结果'); return false; }
  return true;
});
watch(() => [route.query.date, route.query.month], async () => {
  if (route.name !== 'calendar') return;
  const location = parseLocation(route.query);
  if (location.invalid) return;
  if (location.target) shouldScrollToToday.value = false;
  const sameMonth = format(location.date, 'yyyy-MM') === format(currentDate.value, 'yyyy-MM');
  targetedDate.value = location.target; invalidDateLink.value = false;
  if (!sameMonth) currentDate.value = location.date;
  else { await nextTick(); if (active && !isLoading.value && !loadError.value) scrollToTarget(); }
});
onMounted(() => {
  fetchMonthSchedules();
  window.addEventListener('focus', refreshToday);
  document.addEventListener('visibilitychange', refreshToday);
  todayTimer = setInterval(refreshToday, 60000);
});
onBeforeUnmount(() => {
  active = false; monthSequence++; nameSequence++;
  window.removeEventListener('focus', refreshToday);
  document.removeEventListener('visibilitychange', refreshToday);
  if (todayTimer) clearInterval(todayTimer);
});
</script>

<template>
  <div class="calendar-page">
    <!-- 页面标题和导航 -->
    <div class="page-header">
      <div class="header-content">
        <h1 class="page-title">餐食日历</h1>
        <div class="header-actions">
          <div class="month-navigation">
            <el-button 
              @click="changeMonth(-1)" 
              :disabled="isLoading || blocked || !canChangeMonth(-1)"
              aria-label="上个月"
              class="nav-btn"
            >
              <el-icon><ArrowLeft /></el-icon>
            </el-button>
            
            <span class="current-month">{{ currentMonthText }}</span>
            
            <el-button 
              @click="changeMonth(1)" 
              :disabled="isLoading || blocked || !canChangeMonth(1)"
              aria-label="下个月"
              class="nav-btn"
            >
              <el-icon><ArrowRight /></el-icon>
            </el-button>
          </div>
          
          <el-button 
            @click="goToToday" 
            :disabled="isLoading || blocked"
            class="today-btn"
          >
            今天
          </el-button>
          <el-button :disabled="isLoading || blocked || !!arrangingWish" @click="refreshMonth">刷新所选月</el-button>
        </div>
      </div>
    </div>

    <div v-if="targetedDate" class="calendar-notice" role="status"><span>已定位到 {{ targetedDate }}，请核对相应餐次。</span><router-link :to="{ name: 'weeklyPlan', query: { week: targetedDate } }">查看该日期所在周计划 →</router-link></div>
    <div v-else-if="invalidDateLink" class="calendar-notice" role="status">日历链接中的日期无效或超出 2000–2100 年，已打开当前月份。</div>
    <div v-if="!canChangeMonth(-1) || !canChangeMonth(1)" class="calendar-notice" role="status">当前服务器支持 2000 年 1 月至 2100 年 12 月，可通过“今天”返回当前月份。</div>
    <div class="month-picker"><label for="calendar-month-picker">选择月份</label><input id="calendar-month-picker" type="month" min="2000-01" max="2100-12" :value="format(currentDate, 'yyyy-MM')" :disabled="isLoading || blocked || !!arrangingWish" @change="chooseMonth" /><span>可选择 2000–2100 年</span></div>

    <el-alert v-if="deleteIssue" class="delete-review" type="warning" :closable="false" show-icon :title="deleteIssue.conflict ? '安排已被其他成员修改，本次没有删除。' : '删除结果未确认，请先核对最新安排。'">
      <p>{{ deleteIssue.date }} {{ mealTypes.find(type => type.key === deleteIssue.type)?.label }}：{{ deleteIssue.checked ? (deleteIssue.count ? `当前有 ${deleteIssue.count} 道菜` : '当前没有安排') : '尚未核对' }}</p>
      <p>核对不会自动重复删除；先前请求仍可能稍后完成。</p>
      <p v-if="deleteIssue.error">{{ deleteIssue.error }}</p>
      <el-button link type="primary" :loading="checkingDelete" @click="checkDeleteIssue">读取最新安排</el-button>
      <el-button v-if="deleteIssue.checked" link type="primary" :disabled="checkingDelete || confirmingReview" @click="finishDeleteReview">结束核对</el-button>
    </el-alert>

    <div v-if="!isLoading && !loadError && (nameLoading || nameWarning)" class="calendar-notice" role="status">
      <span>{{ nameLoading ? '正在补全旧版排餐中的菜品名称…' : nameWarning }}</span>
      <el-button v-if="nameWarning && !nameLoading" link type="primary" @click="resolveMealNames(scheduleStore.schedules)">重试菜品名称</el-button>
    </div>
    <div v-if="!isLoading && !loadError && (wishlistError || wishlistLoading)" class="calendar-notice" role="status"><span>{{ wishlistLoading ? '正在读取家人想吃提醒，不影响查看日历。' : `${wishlistError}，不影响查看日历。` }}</span><el-button v-if="wishlistError" link type="primary" :disabled="wishlistLoading" @click="loadPartnerWishlist()">{{ wishlistLoading ? '正在重试' : '重试提醒' }}</el-button><router-link :to="{ name: 'wishlist' }">查看想吃清单 →</router-link></div>

    <section v-if="partnerWishlist.length" class="partner-wishlist-banner" aria-label="家人最近想吃">
      <div class="wishlist-banner-heading"><strong>家人最近想吃</strong><router-link :to="{ name: 'wishlist' }">查看全部想吃 →</router-link></div>
      <ul class="wishlist-reminders"><li v-for="item in partnerWishlist" :key="item._id"><div class="wishlist-reminder-title"><strong>{{ item.title || '未命名想吃' }}</strong><small v-if="!wishlistMealId(item) || !item._id">{{ wishlistNeedsRecipe(item) }}</small></div><el-button v-if="wishlistMealId(item) && item._id" size="small" type="primary" :loading="arrangingWish === String(item._id)" :disabled="!!arrangingWish || blocked || isLoading || !!loadError" :aria-label="`安排${item.title || '这道菜'}到今天晚餐`" @click="arrangeWishlistDinner(item)">安排今天晚餐</el-button><router-link v-else :to="{ name: 'wishlist' }" :aria-label="`在想吃清单中核对${item.title || '这条想吃'}`">前往核对 →</router-link></li></ul>
    </section>

    <!-- 移动端月份导航 - 只在移动端显示 -->
    <div class="mobile-month-nav">
      <div class="mobile-nav-controls">
        <el-button 
          @click="changeMonth(-1)" 
          :disabled="isLoading || blocked || !canChangeMonth(-1)"
          aria-label="上个月"
          size="small"
          class="mobile-nav-btn"
        >
          <el-icon><ArrowLeft /></el-icon>
        </el-button>
        
        <span class="mobile-month-text">{{ currentMonthText }}</span>
        
        <el-button 
          @click="changeMonth(1)" 
          :disabled="isLoading || blocked || !canChangeMonth(1)"
          aria-label="下个月"
          size="small"
          class="mobile-nav-btn"
        >
          <el-icon><ArrowRight /></el-icon>
        </el-button>
        
        <el-button 
          @click="goToToday" 
          :disabled="isLoading || blocked"
          size="small"
          class="mobile-today-btn inline"
        >
          今天
        </el-button>
      </div>
      <div class="mobile-date-tools"><label class="mobile-date-jump"><span>日期</span>
        <select aria-label="跳转到本月日期" :disabled="isLoading || blocked || !!loadError || !mobileJumpDates.length" @change="jumpToDate">
          <option value="">{{ mobileJumpDates.length ? '选择日期' : '本月没有已安排日期' }}</option>
          <option v-for="day in mobileJumpDates" :key="format(day, 'yyyy-MM-dd')" :value="format(day, 'yyyy-MM-dd')">{{ format(day, 'M月d日') }} · 周{{ weekDays[getDay(day)] }} · {{ plannedSlotCount(day) ? `已安排 ${plannedSlotCount(day)} 餐` : '未安排' }}</option>
        </select>
      </label>
      <button type="button" class="mobile-jump-filter" :disabled="isLoading || blocked || !!loadError" :aria-pressed="mobileJumpPlannedOnly" @click="mobileJumpPlannedOnly = !mobileJumpPlannedOnly">{{ mobileJumpPlannedOnly ? '显示全部日期' : '只列已安排日期' }}</button>
      <small class="mobile-jump-hint">仅筛选上方日期选项，日历内容不变。</small>
      <el-button class="mobile-refresh" :disabled="isLoading || blocked || !!arrangingWish" @click="refreshMonth">刷新所选月</el-button></div>
    </div>
    
    <el-alert v-if="loadError" type="error" :closable="false" show-icon :title="`无法加载月度安排：${loadError}`"><el-button link type="primary" @click="fetchMonthSchedules()">重新加载</el-button></el-alert>
    <div v-if="!isLoading && !loadError" class="month-summary" aria-label="所选月份安排概览">
      <span class="month-summary-title">{{ currentMonthText }}安排概览</span>
      <span>已显示 <strong>{{ monthSummary.days }}</strong> 天安排</span>
      <span>共 <strong>{{ monthSummary.slots }}</strong> 个餐次</span>
      <small>以最近一次读取为准</small>
      <label class="desktop-date-jump"><span>定位日期</span><select aria-label="定位本月日期" :disabled="blocked" @change="jumpToDate"><option value="">选择日期</option><option v-for="day in calendarDays.filter(Boolean)" :key="format(day, 'yyyy-MM-dd')" :value="format(day, 'yyyy-MM-dd')">{{ format(day, 'M月d日') }} · 周{{ weekDays[getDay(day)] }} · {{ plannedSlotCount(day) ? `已安排 ${plannedSlotCount(day)} 餐` : '未安排' }}</option></select></label>
    </div>
    <el-skeleton v-if="!loadError" :loading="isLoading" animated>
      <template #default>
        <!-- 桌面端日历网格 -->
        <div class="calendar-grid desktop-only">
          <!-- 星期表头 -->
          <div class="calendar-header-row">
            <div 
              v-for="(day, index) in weekDays" 
              :key="index" 
              class="weekday-cell"
            >
              {{ day }}
            </div>
          </div>
          
          <!-- 日历单元格 -->
          <div class="calendar-body">
            <div 
              v-for="(day, index) in calendarDays" 
              :key="index" 
              class="date-cell"
              :aria-current="isTodayDate(day) ? 'date' : undefined"
              :class="{
                'empty-cell': !day,
                'today': isTodayDate(day),
                'target-date': day && format(day, 'yyyy-MM-dd') === targetedDate,
                'different-month': day && getMonth(day) !== getMonth(currentDate)
              }"
            >
              <!-- 日期标题 -->
              <div v-if="day" class="date-header">
                <span class="date-number">{{ format(day, 'd') }}</span>
                <span class="date-badges"><span v-if="isTodayDate(day)" class="date-badge">今天</span><span v-if="format(day, 'yyyy-MM-dd') === targetedDate" class="date-badge">已定位</span><span v-if="!isTodayDate(day) && hasPlannedMeals(day)" class="note-pin" aria-hidden="true"></span></span>
              </div>
              
              <!-- 三餐安排区域 -->
              <div v-if="day" class="meals-container">
                <div 
                  v-for="mealType in mealTypes" 
                  :key="mealType.key"
                  class="meal-slot"
                >
                  <!-- 如果已有安排 -->
                  <template v-if="getDateSchedule(day)?.meals?.[mealType.key]?.length">
                    <div 
                      class="planned-meal"
                      :style="{
                        'border-left': `3px solid ${mealType.color}`,
                        'background-color': `${mealType.color}10`
                      }"
                    >
                      <div class="planned-meal-header">
                        <span class="meal-symbol" :style="{ backgroundColor: mealType.color }">{{ mealType.symbol }}</span>
                        <el-icon class="meal-icon" :style="{ color: mealType.color }">
                          <component :is="mealType.icon" />
                        </el-icon>
                        <span class="meal-label" :style="{ color: mealType.color }">{{ mealType.label }}</span>
                        <div class="meal-actions">
                           <el-button 
                            class="action-btn"
                            type="primary"
                            size="small" 
                            circle
                            :disabled="blocked"
                            :aria-label="`编辑${format(day, 'yyyy-MM-dd')}${mealType.label}`"
                            @click.stop="handleEditSchedule(day, mealType.key)"
                          >
                            <el-icon><Edit /></el-icon>
                          </el-button>
                          <el-button 
                            class="action-btn" 
                            type="danger" 
                            size="small" 
                            circle
                            :disabled="blocked"
                            :aria-label="`删除${format(day, 'yyyy-MM-dd')}${mealType.label}`"
                            @click.stop="handleDeleteSchedule(day, mealType.key)"
                          >
                            <el-icon><Delete /></el-icon>
                          </el-button>
                        </div>
                      </div>
                      
                      <div class="meal-items">
                        <div 
                          v-for="(item, index) in getDateSchedule(day).meals[mealType.key]"
                          :key="(item.meal && (item.meal._id || item.meal.id)) || item._id || item.id || `unavailable-${index}`"
                          class="meal-item"
                          :style="{ 'background-color': mealType.color }"
                        >
                          <span
                            v-if="getAddedBy(item)?.avatarUrl"
                            class="added-by-avatar"
                            :title="getAddedByLabel(item)"
                          >
                            <img :src="resolveUploadedImage(getAddedBy(item).avatarUrl)" :alt="getAddedByLabel(item)" />
                          </span>
                          <span v-else class="added-by-avatar placeholder" role="img" :aria-label="getAddedByLabel(item)" :title="getAddedByLabel(item)">{{ getAddedByInitial(item) || '?' }}</span>
                          <span class="food-dot">●</span>
                          <router-link v-if="calendarRecipeId(item)" class="calendar-recipe-link" :to="{ name: 'MealDetail', params: { id: calendarRecipeId(item) }, query: { calendarDate: format(day, 'yyyy-MM-dd') } }" :aria-label="`查看${format(day, 'yyyy-MM-dd')}${mealType.label}的${findMealById(item).name}菜谱`">{{ findMealById(item).name }}</router-link><span v-else>{{ findMealById(item).name }}</span>
                        </div>
                      </div>
                    </div>
                  </template>
                  
                  <!-- 如果没有安排 -->
                  <button
                    v-else 
                    type="button"
                    class="add-meal" 
                    :disabled="blocked"
                    :aria-label="`安排${format(day, 'yyyy-MM-dd')}${mealType.label}`"
                    @click="navigateToMealSelection(day, mealType.key)"
                    :style="{ 'border-color': `${mealType.color}50` }"
                  >
                    <el-icon class="meal-icon" :style="{ color: mealType.color }">
                      <component :is="mealType.icon" />
                    </el-icon>
                    <span class="meal-label" :style="{ color: mealType.color }">{{ mealType.label }}</span>
                    <el-icon class="add-icon" :style="{ color: mealType.color }"><Plus /></el-icon>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 移动端日期列表 -->
        <div class="mobile-date-list mobile-only">
          <template v-for="(day, index) in calendarDays" :key="index">
            <div 
              v-if="day && getMonth(day) === getMonth(currentDate)"
              class="mobile-date-card"
              :aria-current="isTodayDate(day) ? 'date' : undefined"
              :class="{
                'today': isTodayDate(day),
                'target-date': format(day, 'yyyy-MM-dd') === targetedDate
              }"
            >
              <!-- 日期头部 -->
              <div class="mobile-date-header">
                <div class="date-info">
                  <span class="date-number">{{ format(day, 'd') }}</span>
                  <span class="date-weekday">{{ weekDays[getDay(day)] }}</span>
                  <span v-if="isTodayDate(day)" class="date-badge">今天</span>
                  <span v-if="format(day, 'yyyy-MM-dd') === targetedDate" class="date-badge">已定位</span>
                </div>
              </div>

              <!-- 餐食安排 -->
              <div class="mobile-meals-section">
                <div 
                  v-for="mealType in mealTypes" 
                  :key="mealType.key"
                  class="mobile-meal-type"
                >
                  <div class="meal-type-header">
                    <el-icon class="meal-icon" :style="{ color: mealType.color }">
                      <component :is="mealType.icon" />
                    </el-icon>
                    <span class="meal-type-label" :style="{ color: mealType.color }">{{ mealType.label }}</span>
                    <div class="meal-type-actions">
                      <el-button 
                        v-if="getDateSchedule(day)?.meals?.[mealType.key]?.length"
                        type="primary" 
                        size="small" 
                        circle
                        :disabled="blocked"
                        :aria-label="`编辑${format(day, 'yyyy-MM-dd')}${mealType.label}`"
                        @click="handleEditSchedule(day, mealType.key)"
                      >
                        <el-icon><Edit /></el-icon>
                      </el-button>
                      <el-button 
                        v-if="getDateSchedule(day)?.meals?.[mealType.key]?.length"
                        type="danger" 
                        size="small" 
                        circle
                        :disabled="blocked"
                        :aria-label="`删除${format(day, 'yyyy-MM-dd')}${mealType.label}`"
                        @click="handleDeleteSchedule(day, mealType.key)"
                      >
                        <el-icon><Delete /></el-icon>
                      </el-button>
                    </div>
                  </div>

                  <!-- 如果已有安排 -->
                  <div v-if="getDateSchedule(day)?.meals?.[mealType.key]?.length" class="mobile-meal-items">
                    <div 
                      v-for="(item, index) in getDateSchedule(day).meals[mealType.key]"
                      :key="(item.meal && (item.meal._id || item.meal.id)) || item._id || item.id || `unavailable-${index}`"
                      class="mobile-meal-item"
                      :style="{ 'background-color': mealType.color }"
                    >
                      <span
                        v-if="getAddedBy(item)?.avatarUrl"
                        class="added-by-avatar"
                        :title="getAddedByLabel(item)"
                      >
                        <img :src="resolveUploadedImage(getAddedBy(item).avatarUrl)" :alt="getAddedByLabel(item)" />
                      </span>
                      <span v-else class="added-by-avatar placeholder" role="img" :aria-label="getAddedByLabel(item)" :title="getAddedByLabel(item)">{{ getAddedByInitial(item) || '?' }}</span>
                      <router-link v-if="calendarRecipeId(item)" class="calendar-recipe-link meal-name" :to="{ name: 'MealDetail', params: { id: calendarRecipeId(item) }, query: { calendarDate: format(day, 'yyyy-MM-dd') } }" :aria-label="`查看${format(day, 'yyyy-MM-dd')}${mealType.label}的${findMealById(item).name}菜谱`">{{ findMealById(item).name }}</router-link><span v-else class="meal-name">{{ findMealById(item).name }}</span>
                    </div>
                  </div>

                  <!-- 如果没有安排 -->
                  <button
                    v-else 
                    type="button"
                    class="mobile-add-meal"
                    :disabled="blocked"
                    :aria-label="`安排${format(day, 'yyyy-MM-dd')}${mealType.label}`"
                    @click="navigateToMealSelection(day, mealType.key)"
                    :style="{ 'border-color': `${mealType.color}50` }"
                  >
                    <el-icon class="add-icon" :style="{ color: mealType.color }"><Plus /></el-icon>
                    <span class="add-text" :style="{ color: mealType.color }">添加{{ mealType.label }}</span>
                  </button>
                </div>
              </div>
            </div>
          </template>
        </div>
      </template>
    </el-skeleton>
  </div>
</template>

<style lang="scss" scoped>
.delete-review { background: var(--bg-secondary); border: 1px solid var(--border-color); }
.delete-review :deep(.el-alert__title), .delete-review :deep(.el-alert__description), .delete-review :deep(.el-alert__icon), .delete-review :deep(.el-button) { color: var(--text-primary); }
.delete-review :deep(.el-button) { min-height: 44px; font-weight: 700; text-decoration: underline; }
.delete-review :deep(.el-button:focus-visible) { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.delete-review p { margin: 6px 0; overflow-wrap: anywhere; }
.calendar-notice { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; padding: 12px 16px; border: 1px solid var(--border-color); border-radius: 14px; background: var(--bg-secondary); color: var(--text-primary); font-size: 13px; }
.calendar-notice :deep(.el-button) { min-height: 44px; color: var(--text-primary); font-weight: 700; text-decoration: underline; }
.calendar-notice :deep(.el-button:focus-visible) { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.calendar-notice a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text-primary); font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
.calendar-notice a:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.month-picker { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 16px; border: 1px solid var(--border-color); border-radius: 14px; background: var(--bg-primary); color: var(--text-primary); font-size: 13px; }
.month-picker label { font-weight: 700; }
.month-picker input { box-sizing: border-box; min-height: 44px; max-width: 100%; padding: 6px 10px; border: 1px solid var(--border-color); border-radius: 10px; background: var(--bg-secondary); color: var(--text-primary); font: inherit; }
.month-picker input:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.month-picker span { color: var(--text-secondary); font-size: 12px; }
.partner-wishlist-banner { display: flex; justify-content: space-between; gap: 12px; align-items: center; background: var(--bg-primary); border: 1px solid var(--border-light); border-radius: 16px; padding: 12px 16px; box-shadow: 0 8px 22px var(--shadow-color); }
.add-meal, .mobile-add-meal { width: 100%; font: inherit; }
.partner-wishlist-banner div { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; color: var(--text-secondary); }
.partner-wishlist-banner strong { color: var(--text-primary); }
.partner-wishlist-banner span { background: var(--bg-secondary); border-radius: 999px; padding: 4px 10px; }
.calendar-page {
  padding: 20px;
  display: flex;
  flex-direction: column;
  max-width: 1600px; // 增加日历最大宽度
  margin: 0 auto; // 使日历居中
  height: calc(100vh - var(--header-height)); // 确保页面占满视口高度
}

/* 页面标题和导航 */
.page-header {
  background: var(--bg-primary);
  border-radius: 12px;
  padding: 20px;
  margin-bottom: 20px;
  box-shadow: 0 2px 8px var(--shadow-color);
  
  .header-content {
    display: flex;
    justify-content: space-between;
    align-items: center;
    
    .page-title {
      margin: 0;
      font-size: 24px;
      font-weight: 600;
      color: var(--text-primary);
      background: var(--gradient-primary);
      -webkit-background-clip: text;
      color: transparent;
    }
    
    .header-actions {
      display: flex;
      align-items: center;
      gap: 16px;
      
      .month-navigation {
        display: flex;
        align-items: center;
        gap: 12px;
        
        .nav-btn {
          border-radius: 8px;
          padding: 8px 12px;
        }
        
        .current-month {
          font-size: 16px;
          font-weight: 600;
          color: var(--text-primary);
          min-width: 120px;
          text-align: center;
        }
      }
      
      .today-btn {
        border-radius: 8px;
        padding: 8px 16px;
        background: var(--gradient-primary);
        border: none;
        color: white;
        font-weight: 500;
        
        &:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(216, 95, 101, 0.24);
        }
      }
    }
  }
}

/* 移动端月份导航 - 默认隐藏 */
.mobile-month-nav {
  display: none;
  background: var(--bg-primary);
  border-radius: 12px;
  padding: 10px 12px;
  margin-bottom: 12px;
  box-shadow: 0 2px 8px var(--shadow-color);
  
  /* 吸顶 */
  position: sticky;
  top: 0;
  z-index: 20;
  
  .mobile-nav-controls {
    display: grid;
    grid-template-columns: auto 1fr auto auto; /* 左箭头 | 月份文本自适应 | 右箭头 | 今天 */
    align-items: center;
    gap: 8px;
    .el-button { margin: 0; }
    
    .mobile-nav-btn {
      border-radius: 8px;
      padding: 6px;
    }
    
    .mobile-month-text {
      text-align: center;
      font-size: clamp(13px, 4vw, 16px);
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
    }

    .mobile-today-btn.inline {
      justify-self: end;
      border-radius: 8px;
      padding: 6px 12px;
      background: var(--gradient-primary);
      border: none;
      color: white;
      font-weight: 500;
    }
  }
}

.mobile-date-tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; margin-top: 8px; }
.mobile-date-jump { grid-column: 1 / -1; }
.mobile-jump-filter { grid-column: 1; grid-row: 2; min-height: 44px; padding: 8px 10px; border: 1px solid var(--border-color); border-radius: 12px; background: var(--bg-primary); color: var(--text-primary); font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.mobile-jump-filter[aria-pressed="true"] { border-color: var(--primary-color); }
.mobile-jump-filter:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
.mobile-jump-filter:disabled { opacity: .6; cursor: not-allowed; }
.mobile-jump-hint { grid-column: 1 / -1; grid-row: 3; color: var(--text-primary); font-size: 12px; line-height: 1.5; }
.mobile-date-jump { display: flex; min-width: 0; align-items: center; gap: 6px; color: var(--text-primary); font-size: 13px; }
.mobile-date-jump span { flex: none; white-space: nowrap; }
.mobile-refresh { grid-column: 2; grid-row: 2; min-height: 44px; margin: 0; flex-shrink: 0; }
.mobile-date-jump select { flex: 1; min-height: 44px; min-width: 0; width: 100%; padding: 0 10px; border: 1px solid var(--border-color); border-radius: 12px; background: var(--bg-primary); color: var(--text-primary); font: inherit; }
.mobile-date-jump select:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }

.calendar-grid {
  flex: 1;
  display: flex;
  flex-direction: column;
  background-color: var(--bg-primary);
  border-radius: 12px;
  overflow-y: auto; // 允许垂直滚动
  box-shadow: 0 4px 20px var(--shadow-color);
  
  .calendar-header-row {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    background: var(--gradient-primary);
    color: white;
    position: sticky; // 使表头在滚动时固定
    top: 0;
    z-index: 10;
    
    .weekday-cell {
      padding: 12px;
      text-align: center;
      font-weight: 600;
      font-size: 16px;
    }
  }
  
  .calendar-body {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    flex: 1; // 移除flex: 1，让内容自然撑开
    
    .date-cell {
      position: relative;
      min-height: 145px; // 增加单元格高度
      border: 1px solid var(--border-color);
      padding: 8px;
      display: flex;
      flex-direction: column;
      transition: transform 0.3s, box-shadow 0.3s;
      
      &:hover {
        transform: translateY(-2px);
        box-shadow: 0 5px 15px rgba(0,0,0,0.08);
        z-index: 2;
      }
      
      &.empty-cell {
        background-color: var(--bg-secondary);
      }
      
      &.today {
        box-shadow: inset 0 0 0 2px var(--primary-color);
        
        .date-number {
          background-color: var(--primary-color);
          color: white;
          border-radius: 50%;
          width: 36px;
          height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: bold;
        }
      }
      
      &.different-month {
        opacity: 0.5;
      }
      
      .date-header {
        display: flex;
        justify-content: flex-start;
        margin-bottom: 8px;
        
        .date-number {
          font-size: 16px;
          font-weight: 600;
          width: 36px;
          height: 36px;
          display: flex;
          align-items: center;
          justify-content: center;
        }
      }
      
      .meals-container {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 8px;
        
        .meal-slot {
          flex: 1;
          display: flex;
          flex-direction: column;
          
          .add-meal {
            display: flex;
            align-items: center;
            gap: 5px;
            padding: 8px;
            border-radius: 8px;
            cursor: pointer;
            color: var(--text-secondary);
            border: 1px dashed var(--border-color);
            transition: all 0.3s;
            
            &:hover {
              background-color: var(--bg-secondary);
              transform: translateY(-1px);
              box-shadow: 0 3px 8px rgba(0,0,0,0.05);
            }
            
            .meal-icon {
              font-size: 16px;
            }
            
            .meal-label {
              flex: 1;
              font-size: 14px;
            }
            
            .add-icon {
              font-size: 14px;
            }
          }
          
          .planned-meal {
            border-radius: 8px;
            background-color: rgba(60, 165, 92, 0.05);
            padding: 8px;
            
            .planned-meal-header {
              display: flex;
              align-items: center;
              gap: 5px;
              margin-bottom: 5px;
              
              .meal-icon {
                font-size: 16px;
              }
              
              .meal-label {
                flex: 1;
                font-size: 14px;
                font-weight: 600;
              }
              
              .meal-actions {
                display: flex;
                gap: 5px;
                opacity: 0;
                transition: opacity 0.2s;
              }

              .delete-btn { // for backward compatibility if any
                opacity: 0;
                transition: opacity 0.2s;
              }
            }
            
            &:hover .planned-meal-header .meal-actions,
            &:hover .planned-meal-header .delete-btn {
              opacity: 1;
            }
            
            .meal-items {
              display: flex;
              flex-wrap: wrap;
              gap: 4px;
              
              .meal-item {
                display: inline-flex;
                align-items: center;
                color: white;
                border-radius: 4px;
                padding: 2px 8px;
                font-size: 12px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                max-width: 100%;

                .added-by-avatar {
                  width: 16px;
                  height: 16px;
                  border-radius: 999px;
                  overflow: hidden;
                  display: inline-flex;
                  align-items: center;
                  justify-content: center;
                  margin-right: 6px;
                  background: rgba(255, 255, 255, 0.25);
                  flex: 0 0 16px;

                  img {
                    width: 100%;
                    height: 100%;
                    object-fit: cover;
                    display: block;
                  }

                  &.placeholder {
                    font-size: 10px;
                    font-weight: 700;
                    color: rgba(255, 255, 255, 0.9);
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

/* 桌面端和移动端显示控制 */
.desktop-only {
  display: block;
}

.mobile-only {
  display: none;
}

/* 移动端日期列表样式 */
.mobile-date-list {
  display: none; /* 默认隐藏 */
  flex-direction: column;
  gap: 12px; /* 原16 改为12 */
  padding: 0 4px;
  
  .mobile-date-card {
    background: var(--bg-primary);
    border-radius: 10px; /* 原12 改为10 */
    padding: 12px; /* 原16 改为12 */
    box-shadow: 0 2px 8px var(--shadow-color);
    border: 1px solid var(--border-color);
    
    &.today {
      border: 2px solid var(--primary-color);
      box-shadow: 0 4px 12px rgba(216, 95, 101, 0.18);
    }
    
    .mobile-date-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 10px; /* 原16 改为10 */
      padding-bottom: 8px; /* 原12 改为8 */
      border-bottom: 1px solid var(--border-light);
      
      .date-info {
        display: flex;
        align-items: center;
        gap: 6px; /* 原8 改为6 */
        
        .date-number {
          font-size: 20px; /* 原24 改为20 */
          font-weight: 700;
          color: var(--text-primary);
        }
        
        .date-weekday {
          font-size: 14px; /* 原16 改为14 */
          color: var(--text-secondary);
          font-weight: 500;
        }
      }
    }
    
    .mobile-meals-section {
      display: flex;
      flex-direction: column;
      gap: 10px; /* 原12 改为10 */
      
      .mobile-meal-type {
        .meal-type-header {
          display: flex;
          align-items: center;
          gap: 6px; /* 原8 改为6 */
          margin-bottom: 6px; /* 原8 改为6 */
          
          .meal-icon {
            font-size: 14px; /* 原16 改为14 */
          }
          
          .meal-type-label {
            font-size: 13px; /* 原14 改为13 */
            font-weight: 600;
            flex: 1; /* 让标题占满，按钮靠右 */
          }

          .meal-type-actions {
            display: flex;
            gap: 6px;
            
            .el-button {
              width: 30px;
              height: 30px;
            }
          }
        }
        
        .mobile-meal-items {
          display: flex;
          flex-direction: column;
          gap: 6px; /* 原8 改为6 */
          
          .mobile-meal-item {
            display: flex;
            align-items: center;
            padding: 10px; /* 原12 改为10 */
            border-radius: 8px;
            color: white;

            .added-by-avatar {
              width: 18px;
              height: 18px;
              border-radius: 999px;
              overflow: hidden;
              display: inline-flex;
              align-items: center;
              justify-content: center;
              margin-right: 8px;
              background: rgba(255, 255, 255, 0.25);
              flex: 0 0 18px;

              img {
                width: 100%;
                height: 100%;
                object-fit: cover;
                display: block;
              }

              &.placeholder {
                font-size: 11px;
                font-weight: 700;
                color: rgba(255, 255, 255, 0.9);
              }
            }
            
            .meal-name {
              font-size: 13px; /* 原14 改为13 */
              font-weight: 500;
              flex: 1;
            }
          }
        }
        
        .mobile-add-meal {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px; /* 原8 改为6 */
          padding: 12px; /* 原16 改为12 */
          border: 2px dashed;
          border-radius: 8px;
          background: var(--bg-secondary);
          cursor: pointer;
          transition: all 0.3s ease;
          
          &:hover {
            background: var(--bg-tertiary);
            transform: translateY(-1px);
          }
          
          .add-icon {
            font-size: 14px; /* 原16 改为14 */
          }
          
          .add-text {
            font-size: 13px; /* 原14 改为13 */
            font-weight: 500;
          }
        }
      }
    }
  }
}

// 响应式调整
@media (max-width: 768px) {
  .page-header {
    .header-content {
      flex-direction: column;
      align-items: flex-start;
      gap: 12px;
      
      /* 隐藏桌面端月份导航与今天按钮，避免与移动端重复 */
      .header-actions {
        display: none;
      }
    }
  }
  
  .mobile-month-nav {
    display: block;
  }

  /* 移动端显示控制 */
  .desktop-only {
    display: none !important;
  }
  
  .mobile-only {
    display: block !important;
  }
  
  /* 移动端日期列表显示 */
  .mobile-date-list {
    display: flex !important;
  }

  .calendar-grid {
    .calendar-body {
      .date-cell {
        min-height: 80px;
        padding: 4px;
        
        .date-header {
          margin-bottom: 4px;
        }
        
        .meals-container {
          gap: 4px;
          
          .meal-slot {
            .add-meal, .planned-meal {
              padding: 3px;
              
              .meal-icon, .add-icon {
                font-size: 12px;
              }
              
              .meal-label {
                font-size: 12px;
              }
            }
            
            .planned-meal {
              .meal-items {
                .meal-item {
                  font-size: 10px;
                  padding: 1px 4px;
                }
              }
            }
          }
        }
      }
    }
  }
}


/* Cozy polaroid calendar override */
.partner-wishlist-banner { display: flex; justify-content: space-between; gap: 12px; align-items: center; background: var(--bg-primary); border: 1px solid var(--border-light); border-radius: 16px; padding: 12px 16px; box-shadow: 0 8px 22px var(--shadow-color); }
.partner-wishlist-banner div { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; color: var(--text-secondary); }
.partner-wishlist-banner strong { color: var(--text-primary); }
.partner-wishlist-banner span { background: var(--bg-secondary); border-radius: 999px; padding: 4px 10px; }
.calendar-page {
  height: auto;
  min-height: calc(100vh - var(--header-height));
  padding: 0;
}

.page-header {
  border: 1px solid rgba(224, 159, 103, 0.18);
  border-radius: 28px;
  background: linear-gradient(135deg, rgba(253, 251, 247, 0.96), rgba(245, 235, 230, 0.82));
  box-shadow: 0 18px 46px rgba(117, 78, 58, 0.1);
}

.page-header .header-content .page-title {
  font-size: 30px;
  color: #4a3e3d;
  background: none;
  -webkit-text-fill-color: initial;
}

.month-navigation,
.mobile-month-nav {
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.56);
  border: 1px solid rgba(224, 159, 103, 0.18);
  padding: 6px;
}

.nav-btn,
.mobile-nav-btn,
.today-btn,
.mobile-today-btn.inline {
  border: 0;
  border-radius: 999px !important;
  transition: all 0.3s ease-in-out;
}

.today-btn,
.mobile-today-btn.inline {
  background: linear-gradient(135deg, #ffb4a2, #e09f67) !important;
  box-shadow: 0 12px 24px rgba(224, 159, 103, 0.22);
}

.calendar-grid {
  padding: 18px;
  border: 1px solid rgba(224, 159, 103, 0.18);
  border-radius: 30px;
  background: rgba(253, 251, 247, 0.72);
  box-shadow: 0 18px 48px rgba(117, 78, 58, 0.1);
}

.calendar-grid .calendar-header-row {
  gap: 10px;
  margin-bottom: 12px;
  background: transparent;
  color: #7d6c67;
}

.calendar-grid .calendar-header-row .weekday-cell {
  border-radius: 999px;
  background: rgba(245, 235, 230, 0.74);
  color: #7d6c67;
}

.calendar-grid .calendar-body {
  gap: 14px;
}

.calendar-grid .calendar-body .date-cell {
  min-height: 178px;
  border: 1px solid rgba(224, 159, 103, 0.18);
  border-radius: 22px;
  background: #fffdf9;
  box-shadow: 0 12px 28px rgba(117, 78, 58, 0.1);
  transform: rotate(-0.35deg);
  transition: all 0.3s ease-in-out;
}

.calendar-grid .calendar-body .date-cell:nth-child(2n) {
  transform: rotate(0.28deg);
}

.calendar-grid .calendar-body .date-cell:hover {
  transform: translateY(-6px) rotate(0deg);
  box-shadow: 0 20px 40px rgba(117, 78, 58, 0.16);
}

.calendar-grid .calendar-body .date-cell.empty-cell {
  opacity: 0.52;
  background: rgba(245, 235, 230, 0.42);
  box-shadow: none;
}

.calendar-grid .calendar-body .date-cell.has-plan {
  background: linear-gradient(180deg, #fffdf9 0%, rgba(255, 180, 162, 0.08) 100%);
}

.calendar-grid .calendar-body .date-cell.today {
  border-color: rgba(255, 180, 162, 0.86);
  box-shadow: 0 0 0 3px rgba(255, 180, 162, 0.2), 0 20px 42px rgba(255, 180, 162, 0.2);
}

.calendar-grid .calendar-body .date-cell.today::after {
  content: '';
  position: absolute;
  inset: 8px;
  border: 2px dashed rgba(255, 180, 162, 0.8);
  border-radius: 18px;
  pointer-events: none;
}

.calendar-grid .calendar-body .date-cell .date-header {
  align-items: center;
  justify-content: space-between;
}

.calendar-grid .calendar-body .date-cell.today .date-number,
.calendar-grid .calendar-body .date-cell .date-number {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  color: #4a3e3d;
  background: rgba(245, 235, 230, 0.86);
}

.date-badges { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px; }
.date-badge { display: inline-flex; align-items: center; padding: 3px 7px; border: 1px solid var(--border-color); border-radius: 999px; background: var(--bg-secondary); color: var(--text-primary); font-size: 11px; line-height: 1.4; font-weight: 700; white-space: nowrap; }

.note-pin {
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #e09f67;
  box-shadow: 0 0 0 5px rgba(224, 159, 103, 0.16);
}

.calendar-grid .calendar-body .date-cell .meals-container .meal-slot .add-meal,
.calendar-grid .calendar-body .date-cell .meals-container .meal-slot .planned-meal {
  border-radius: 16px;
  border: 1px dashed rgba(224, 159, 103, 0.28) !important;
  background: rgba(245, 235, 230, 0.42) !important;
}

.calendar-grid .calendar-body .date-cell .meals-container .meal-slot .planned-meal {
  border-style: solid !important;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.38);
}

.meal-symbol {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  color: white;
  font-size: 11px;
  font-weight: 800;
  flex: 0 0 22px;
}

.calendar-grid .meal-items .meal-item {
  gap: 4px;
  max-width: 100%;
  border-radius: 999px !important;
  padding: 4px 9px !important;
  color: #fffaf3;
  box-shadow: 0 8px 16px rgba(117, 78, 58, 0.12);
}

.food-dot {
  font-size: 8px;
  opacity: 0.82;
}

.mobile-date-list .mobile-date-card {
  border-radius: 24px;
  border-color: rgba(224, 159, 103, 0.2);
  background: #fffdf9;
  box-shadow: 0 16px 34px rgba(117, 78, 58, 0.11);
}

.mobile-date-list .mobile-date-card.today {
  border-color: rgba(255, 180, 162, 0.82);
  box-shadow: 0 0 0 3px rgba(255, 180, 162, 0.18), 0 18px 38px rgba(255, 180, 162, 0.18);
}
.calendar-grid .calendar-body .date-cell.target-date, .mobile-date-list .mobile-date-card.target-date { outline: 3px solid var(--secondary-color); outline-offset: 2px; }

.mobile-add-meal,
.mobile-meal-item {
  border-radius: 16px !important;
}

@media (max-width: 768px) {
  .partner-wishlist-banner { display: flex; justify-content: space-between; gap: 12px; align-items: center; background: var(--bg-primary); border: 1px solid var(--border-light); border-radius: 16px; padding: 12px 16px; box-shadow: 0 8px 22px var(--shadow-color); }
.partner-wishlist-banner div { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; color: var(--text-secondary); }
.partner-wishlist-banner strong { color: var(--text-primary); }
.partner-wishlist-banner span { background: var(--bg-secondary); border-radius: 999px; padding: 4px 10px; }
.calendar-page {
    padding: 0;
  }

  .page-header {
    border-radius: 22px;
    margin-bottom: 12px;
  }

  .page-header .header-content .page-title {
    font-size: 24px;
  }

  .mobile-month-nav {
    top: var(--header-height);
    border-radius: 20px;
  }
}

.calendar-recipe-link { display: inline-flex; align-items: center; min-width: 0; max-width: 100%; padding: 4px 8px; border-radius: 8px; background: #fffaf5; color: #43251c; font-size: 12px; font-weight: 700; text-decoration: underline; text-underline-offset: 2px; overflow-wrap: anywhere; }
.calendar-recipe-link:focus-visible { outline: 3px solid #43251c; outline-offset: 2px; }
@media (max-width: 768px) { .calendar-recipe-link { min-height: 44px; } }
.partner-wishlist-banner { display: block; padding: 16px; }
.partner-wishlist-banner .wishlist-banner-heading { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.partner-wishlist-banner a { color: var(--text-primary); font-size: 13px; font-weight: 700; text-decoration: underline; text-underline-offset: 3px; }
.partner-wishlist-banner a:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 3px; }
.wishlist-reminders { display: grid; gap: 8px; padding: 0; margin: 12px 0 0; list-style: none; }
.wishlist-reminders li { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-width: 0; padding: 10px 12px; border-radius: 12px; background: var(--bg-secondary); }
.partner-wishlist-banner .wishlist-reminder-title { display: grid; gap: 3px; min-width: 0; }
.wishlist-reminder-title strong { overflow-wrap: anywhere; }
.wishlist-reminder-title small { color: var(--text-primary); font-size: 12px; }
.wishlist-reminders .el-button, .wishlist-reminders a { flex-shrink: 0; min-height: 44px; }
.wishlist-reminders a { display: inline-flex; align-items: center; }
.month-summary { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 18px; padding: 12px 18px; border: 1px solid var(--border-color); border-radius: 16px; background: var(--bg-primary); color: var(--text-primary); font-size: 13px; }
.month-summary-title { font-weight: 700; }
.month-summary strong { font-size: 16px; }
.month-summary small { color: var(--text-primary); font-size: 12px; }
.desktop-date-jump { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; font-weight: 700; }
.desktop-date-jump select { min-height: 44px; max-width: 100%; padding: 6px 10px; border: 1px solid var(--border-color); border-radius: 10px; background: var(--bg-secondary); color: var(--text-primary); font: inherit; }
.desktop-date-jump select:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
@media (max-width: 768px) { .desktop-date-jump { display: none; } }
@media (max-width: 400px) { .wishlist-reminders li { flex-wrap: wrap; } }
</style>
