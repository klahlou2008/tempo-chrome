'use strict';
importScripts('finder.js');
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({id: 'tempo-link', title: 'Check in Tempo', contexts: ['link'], targetUrlPatterns: ['https://*/*']});
    chrome.contextMenus.create({id:'tempo-page', title:'Find downloads on this page', contexts:['page'], documentUrlPatterns:['https://*/*','http://*/*']});
  });
});
const page = chrome.runtime.getURL('index.html');
async function show(payload) {
  // Only an opaque ID goes in the navigation history, never a signed link.
  const key = crypto.randomUUID();
  await chrome.storage.session.set({[key]: payload});
  try { await chrome.tabs.create({url: page + '#' + key}); }
  catch { await chrome.storage.session.remove(key); }
}
async function scanTab(tab) {
  if (/^chrome:\/\/downloads/.test(tab?.url)) return show({downloads:true});
  if (!/^https?:\/\//i.test(tab?.url)) return chrome.tabs.create({url:page});
  try {
    const [frame] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:findTempoLinks});
    if (frame?.result) return show({scan:frame.result,tabId:tab.id});
  } catch {}
  return show({url:tab.url});
}
chrome.action.onClicked.addListener(scanTab);
chrome.contextMenus.onClicked.addListener((info,tab) => {
  if (info.menuItemId==='tempo-page') return scanTab(tab);
  if (info.menuItemId==='tempo-link' && info.linkUrl?.startsWith('https://')) return show({url:info.linkUrl});
});
