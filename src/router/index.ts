import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: () => import('@/views/HomeView.vue') },
  { path: '/lobby', name: 'lobby', component: () => import('@/views/LobbyView.vue') },
  { path: '/game', name: 'game', component: () => import('@/views/GameRoom.vue') },
  { path: '/daily', name: 'daily', component: () => import('@/views/DailyView.vue') },
  { path: '/tv', name: 'tv', component: () => import('@/views/TvView.vue') },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
});
