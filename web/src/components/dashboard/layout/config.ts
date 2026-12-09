import type { NavItemConfig } from '@/types/nav';
import { paths } from '@/paths';

export const navItems = [
  { key: 'overview', title: 'Overview', href: paths.dashboard.overview, icon: 'chart-pie' ,badge:false},
  { key: 'messages', title: 'Messages', href: paths.dashboard.messages, icon: 'chat',badge:true },
 
  { key: 'truckgroup', title: 'Truck Groups', href: paths.dashboard.truck_group, icon: 'truck',badge:false },
  { key: 'truckchat', title: 'Truck Chat', href: paths.dashboard.truck_chat, icon: 'truck',badge:true },
    { key: 'groups', title: 'Groups', href: paths.dashboard.groups, icon: 'users',badge:true },

   { key: 'boardcast_messages', title: 'Broadcast Messages', href: paths.dashboard.broadcast_messages, icon: 'satellite',badge:true },
  { key: 'loads', title: 'Loads', href: paths.dashboard.loads, icon: 'package', badge: false },
  { key: 'calls', title: 'Calls', href: paths.dashboard.calls, icon: 'phone', badge: false },
  { key: 'system_messages', title: 'System Messages', href: paths.dashboard.system_messages, icon: 'chat', badge: true },
  { key: 'templates', title: 'Templates', href: paths.dashboard.templates, icon: 'template',badge:false },

  { key: 'user', title: 'Users', href: `${paths.dashboard.users}/staff`, icon: 'user' ,badge:false, items:[{ key: 'user', title: 'Users', href: paths.dashboard.users, icon: 'user' ,badge:false}]},
  { key: 'driver', title: 'Drivers', href: `${paths.dashboard.users}/driver`, icon: 'user' ,badge:false, items:[{badge:false, key: 'user', title: 'Users', href: paths.dashboard.users, icon: 'user' ,}]},
  { key: 'channels', title: 'Channels', href: paths.dashboard.channels, icon: 'channels',badge:false },
  { key: 'channel Members', title: 'Channel Members', href: paths.channel.members, icon: 'users-four',badge:false },
  { key: 'training', title: 'Training Section', href: paths.dashboard.trainings, icon: 'users-four',badge:false },
  { key: 'staff chat', title: 'Staff Chat', href: paths.dashboard.staff_chat, icon: 'chat',badge:true },
  { key: 'scale_checks', title: 'Scale checks', href: paths.compliance.scaleChecks, icon: 'scales', badge: false },
  { key: 'equipment', title: 'Equipment', href: paths.compliance.equipment, icon: 'trailer', badge: false },
  { key: 'automation', title: 'Automation', href: paths.dashboard.automation, icon: 'robot', badge: false, matcher: { type: 'startsWith', href: paths.dashboard.automation } },
  { key: 'app_versions', title: 'App Versions', href: paths.dashboard.app_versions, icon: 'mobile', badge: false, adminOnly: true },
  { key: 'reports', title: 'Reports', href: paths.dashboard.reports, icon: 'chart-bar', badge: false, adminOnly: true, matcher: { type: 'startsWith', href: paths.dashboard.reports } },


  // { key: 'error', title: 'Error', href: paths.errors.notFound, icon: 'x-square' },
] satisfies NavItemConfig[];
