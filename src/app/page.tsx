"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import ExpertTeamList from "@/components/ExpertTeamList";
import { Bot, Sparkles, Radio, Cpu, Network, Menu, X, BookOpen } from "lucide-react";
import BrandSelector, { BRANDS } from "@/components/BrandSelector";
import ProjectSelector from "@/components/ProjectSelector";
import Button from "@/components/ui/Button";
import ChatBox from "@/components/ChatBox";
import WorkspaceBoard from "@/components/WorkspaceBoard";
import MobileBottomNav from "@/components/MobileBottomNav";
import DerivativesEntry from "@/components/DerivativesEntry";
import NeedsAttentionEntry from "@/components/NeedsAttentionEntry";
import { readProjects, subscribeToProjects } from "@/lib/projects-store";

export default function DashboardPage() {
  const [activeBrandId, setActiveBrandId] = useState<string>("brand_a_i8");
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [currentMode, setCurrentMode] = useState<"brand" | "project">("brand");
  const [aiProvider, setAiProvider] = useState<string>("");
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"chat" | "board">("chat");
  const [projectsCache, setProjectsCache] = useState<any[]>([]);
  const [autoPipelineEnabled, setAutoPipelineEnabled] = useState(false);

  useEffect(() => {
    // 從自動流水線帶文案過來時：切到指定品牌並打開看板
    try {
      const params = new URLSearchParams(window.location.search);
      const brand = params.get("brand");
      if (brand && BRANDS.some((item) => item.id === brand)) { setActiveBrandId(brand); setCurrentMode("brand"); setActiveTab("board"); }
    } catch {}
    const saved = localStorage.getItem("ai_provider_override");
    if (saved !== null) {
      setAiProvider(saved);
    }

    // 初次載入專案清單，之後靠事件更新（不再輪詢）
    setProjectsCache(readProjects());
    void fetch("/api/auto-pipeline?view=enabled", { cache: "no-store" })
      .then((response) => { if (response.ok) setAutoPipelineEnabled(true); })
      .catch(() => setAutoPipelineEnabled(false));
    return subscribeToProjects(setProjectsCache);
  }, []);

  const handleProviderChange = (newProvider: string) => {
    setAiProvider(newProvider);
    localStorage.setItem("ai_provider_override", newProvider);
  };

  const activeBrand = BRANDS.find((b) => b.id === activeBrandId) || BRANDS[0];

  const resolvedBrandId = currentMode === "project" && activeProjectId ? activeProjectId : activeBrandId;

  const getActiveEntityName = () => {
    if (currentMode === "project") {
      const p = projectsCache.find(x => x.id === activeProjectId);
      return p ? p.name : "階段專案";
    }
    return activeBrand.name;
  };

  const activeBrandName = getActiveEntityName();

  return (
    <main className="min-h-dvh h-dvh bg-slate-950 text-slate-100 flex flex-col font-sans overflow-hidden bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-black">
      {/* Header bar */}
      <header className="min-h-16 pt-safe px-safe bg-slate-900/30 border-b border-slate-800/60 backdrop-blur-md flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Hamburger menu for mobile drawer */}
          <button
            onClick={() => setIsDrawerOpen(true)}
            className="max-sm:hidden flex lg:hidden min-h-11 min-w-11 items-center justify-center p-2 text-slate-400 hover:text-slate-200 bg-slate-900/40 border border-slate-800/80 rounded-xl cursor-pointer transition-colors"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="p-2 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-400 hidden sm:block">
            <Cpu className="w-5 h-5 animate-pulse" />
          </div>
          <div>
            <h1 className="text-xs sm:text-sm font-extrabold tracking-wider bg-gradient-to-r from-slate-100 to-slate-400 bg-clip-text text-transparent uppercase">
              AI 團隊決策大腦
            </h1>
            <p className="text-[11px] sm:text-[10px] text-slate-500 font-bold uppercase tracking-widest mt-0.5">
              AI Team Command & Control Panel
            </p>
          </div>
        </div>

        {/* Live Status indicator & AI Provider Selector */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex min-w-0 items-center gap-1 sm:gap-2 bg-slate-900/60 border border-slate-800/80 rounded-xl px-1.5 sm:px-3 py-1.5 backdrop-blur-md">
            <Radio className="w-3.5 h-3.5 text-amber-400 animate-pulse animate-duration-3000 hidden xs:inline" />
            <span className="whitespace-nowrap text-[11px] sm:text-[10px] text-slate-400 font-bold uppercase tracking-wider">AI 大腦:</span>
            <select
              value={aiProvider}
              onChange={(e) => handleProviderChange(e.target.value)}
              className="min-w-0 max-w-[28vw] truncate bg-transparent text-[10px] sm:max-w-none sm:text-xs font-extrabold text-slate-100 focus:outline-none cursor-pointer pr-1"
              suppressHydrationWarning
            >
              <option value="" className="bg-slate-950 text-slate-200">伺服器預設（環境變數）</option>
              <option value="mock" className="bg-slate-950 text-slate-200">本地模擬 (Mock，不產生真文章)</option>
              <option value="openai:gpt-6.1-sol" className="bg-slate-950 text-slate-200">OpenAI (GPT-6.1 Sol)</option>
              <option value="openai:gpt-6-luna" className="bg-slate-950 text-slate-200">OpenAI (GPT-6 Luna，最省)</option>
              <option value="openai" className="bg-slate-950 text-slate-200">OpenAI (環境變數預設模型)</option>
              <option value="gemini" className="bg-slate-950 text-slate-200">Google Gemini</option>
              <option value="anthropic" className="bg-slate-950 text-slate-200">Anthropic Claude</option>
              <option value="n8n" className="bg-slate-950 text-slate-200">n8n Webhook</option>
            </select>
          </div>

          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-bold">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
            系統主大腦連線中
          </div>
          {autoPipelineEnabled && <Link href="/auto-pipeline" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20 sm:text-xs">自動流水線</Link>}
          <NeedsAttentionEntry />
          <DerivativesEntry />
          <Link href="/special-writing" className="hidden rounded-lg border border-fuchsia-500/30 bg-fuchsia-500/10 px-2.5 py-2 text-[10px] font-semibold text-fuchsia-200 transition active:scale-95 hover:bg-fuchsia-500/20 sm:inline-flex sm:text-xs">特殊寫法</Link>
          <Link href="/wechat" className="hidden rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 py-2 text-[10px] font-semibold text-teal-200 transition active:scale-95 hover:bg-teal-500/20 sm:inline-flex sm:text-xs">和频共振服务号</Link>
        </div>
      </header>

      {aiProvider === "mock" && (
        <div className="mx-3 mt-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-200">
          目前 AI 大腦是「本地模擬 (Mock)」，不會呼叫真的模型：文體生成不會依長度與主張產稿，改寫平台也只是套模板。請在右上角「AI 大腦」改選 OpenAI、Gemini 或 Anthropic Claude。
        </div>
      )}

      {/* Brand drawer for mobile/tablet */}
      {isDrawerOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden transition-opacity duration-300 animate-in fade-in"
            onClick={() => setIsDrawerOpen(false)}
          />
          {/* Drawer container */}
          <div
            className="fixed inset-y-0 left-0 z-50 w-72 bg-slate-950/95 border-r border-slate-800 p-5 lg:hidden flex flex-col justify-between overflow-y-auto transition-transform duration-300 ease-in-out transform translate-x-0"
          >
            <div className="space-y-6 flex-1 flex flex-col">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                  品牌團隊與決策核心
                </span>
                <button
                  onClick={() => setIsDrawerOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-200 bg-slate-900 border border-slate-800 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Mode Toggle (Segmented Control) */}
              <div className="w-full bg-slate-900/60 border border-slate-800/80 rounded-xl p-1 flex">
                <Button
                  variant="ghost"
                  active={currentMode === "brand"}
                  onClick={() => setCurrentMode("brand")}
                  className="flex-1"
                >
                  長期品牌
                </Button>
                <Button
                  variant="ghost"
                  active={currentMode === "project"}
                  onClick={() => {
                    setCurrentMode("project");
                    if (!activeProjectId && projectsCache.length > 0) {
                      setActiveProjectId(projectsCache[0].id);
                    }
                  }}
                  className="flex-1"
                >
                  階段專案
                </Button>
              </div>

              {/* Brand or Project Dropdown Selector */}
              {currentMode === "brand" ? (
                <BrandSelector 
                  activeBrandId={activeBrandId} 
                  onChangeBrand={(id) => {
                    setActiveBrandId(id);
                    setIsDrawerOpen(false); // Auto close drawer on select
                  }} 
                />
              ) : (
                <ProjectSelector
                  activeProjectId={activeProjectId}
                  onChangeProject={(id) => {
                    setActiveProjectId(id);
                    setIsDrawerOpen(false); // Auto close drawer on select
                  }}
                />
              )}

              {/* Erick Profile Widget */}
              <div className="p-4 rounded-xl border border-slate-800/80 bg-slate-950/40 space-y-4">
                <div className="flex flex-col items-center text-center space-y-2">
                  <div className="relative">
                    <div className="w-16 h-16 rounded-full bg-gradient-to-tr from-amber-500 via-orange-500 to-yellow-500 flex items-center justify-center border border-amber-400/20">
                      <Bot className="w-8 h-8 text-slate-950" />
                    </div>
                    <div className="absolute -bottom-1 -right-1 p-1 bg-slate-900 rounded-full border border-slate-800">
                      <Radio className="w-3 h-3 text-emerald-400 animate-pulse" />
                    </div>
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-slate-100">Erick 營運長</h3>
                    <p className="text-[10px] text-amber-400 font-bold uppercase tracking-wider mt-0.5">團隊總指揮 (COO)</p>
                  </div>
                </div>

                <div className="border-t border-slate-800/80 my-3" />

                {/* Expert Team Stats */}
                <div className="space-y-2.5">
                  <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    直轄 AI 專家團隊
                  </h4>
                  <ExpertTeamList onPick={() => { setIsDrawerOpen(false); setActiveTab("board"); }} />
                </div>
              </div>
            </div>

            {/* Sidebar Footer */}
            <div className="space-y-2 pt-4">
              <Link href="/knowledge-import" onClick={() => setIsDrawerOpen(false)} className="flex items-center gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/15">
                <BookOpen className="h-4 w-4" />知識庫匯入
              </Link>
              <Link href="/structure-check" onClick={() => setIsDrawerOpen(false)} className="flex items-center gap-2 rounded-xl border border-violet-500/25 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-200 transition active:scale-95 hover:bg-violet-500/15">
                <BookOpen className="h-4 w-4" />流量結構對照檢視
              </Link>
              <Link href="/wechat" onClick={() => setIsDrawerOpen(false)} className="flex items-center gap-2 rounded-xl border border-teal-500/25 bg-teal-500/10 px-3 py-2 text-xs font-semibold text-teal-200 transition active:scale-95 hover:bg-teal-500/15">
                <BookOpen className="h-4 w-4" />和频共振服务号
              </Link>
              <Link href="/special-writing" onClick={() => setIsDrawerOpen(false)} className="flex items-center gap-2 rounded-xl border border-fuchsia-500/25 bg-fuchsia-500/10 px-3 py-2 text-xs font-semibold text-fuchsia-200 transition active:scale-95 hover:bg-fuchsia-500/15">
                <Sparkles className="h-4 w-4" />特殊寫法
              </Link>
              <div className="flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 bg-slate-950/30 border border-slate-850 rounded-xl">
                <Network className="w-3.5 h-3.5 text-slate-500" />
                <div className="truncate">
                  <span className="block text-[8px] text-slate-600 font-bold uppercase">當前領域</span>
                  <span className="block font-semibold text-slate-300 text-[10px] truncate">{activeBrandName}</span>
                </div>
              </div>
              <p className="text-[9px] text-slate-600 text-center font-semibold uppercase tracking-wider">
                AI Team Dashboard v1.0
              </p>
            </div>
          </div>
        </>
      )}

      {/* Mobile Tabs selector (only visible below lg) */}
      <div className="max-sm:hidden flex lg:hidden px-4 sm:px-6 pt-4 shrink-0">
        <div className="w-full flex bg-slate-900/60 border border-slate-800/80 rounded-2xl p-1 backdrop-blur-md">
          <button
            onClick={() => setActiveTab("chat")}
            className={`flex-1 py-2.5 text-xs font-extrabold rounded-xl transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === "chat"
                ? "bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md shadow-amber-500/5"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Bot className="w-4 h-4" />
            對話與總指揮
          </button>
          <button
            onClick={() => setActiveTab("board")}
            className={`flex-1 py-2.5 text-xs font-extrabold rounded-xl transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === "board"
                ? "bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-md shadow-amber-500/5"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Sparkles className="w-4 h-4" />
            專家工作看板
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col lg:flex-row p-4 sm:p-6 gap-4 sm:gap-6 overflow-hidden">
        {/* Left Column (Brand Switcher & Profile Card) - Hidden on mobile, shown on desktop */}
        <div className="hidden lg:flex lg:w-1/4 xl:w-1/5 flex flex-col gap-6 h-full min-h-0 overflow-y-auto bg-slate-900/20 border border-slate-800/60 p-5 rounded-2xl backdrop-blur-md shrink-0">
          <div className="space-y-6">
            {/* Mode Toggle (Segmented Control) */}
            <div className="w-full bg-slate-900/60 border border-slate-800/80 rounded-xl p-1 flex">
              <Button
                variant="ghost"
                active={currentMode === "brand"}
                onClick={() => setCurrentMode("brand")}
                className="flex-1"
              >
                長期品牌
              </Button>
              <Button
                variant="ghost"
                active={currentMode === "project"}
                onClick={() => {
                  setCurrentMode("project");
                  if (!activeProjectId && projectsCache.length > 0) {
                    setActiveProjectId(projectsCache[0].id);
                  }
                }}
                className="flex-1"
              >
                階段專案
              </Button>
            </div>

            {/* Brand or Project Dropdown Selector */}
            {currentMode === "brand" ? (
              <BrandSelector 
                activeBrandId={activeBrandId} 
                onChangeBrand={setActiveBrandId} 
              />
            ) : (
              <ProjectSelector
                activeProjectId={activeProjectId}
                onChangeProject={setActiveProjectId}
              />
            )}

            {/* Erick Profile Widget */}
            <div className="p-4 rounded-xl border border-slate-800/80 bg-slate-950/40 space-y-4">
              <div className="flex flex-col items-center text-center space-y-2">
                <div className="relative">
                  <div className="w-16 h-16 rounded-full bg-gradient-to-tr from-amber-500 via-orange-500 to-yellow-500 flex items-center justify-center shadow-xl shadow-amber-500/10 border border-amber-400/20">
                    <Bot className="w-8 h-8 text-slate-950" />
                  </div>
                  <div className="absolute -bottom-1 -right-1 p-1 bg-slate-900 rounded-full border border-slate-800">
                    <Radio className="w-3 h-3 text-emerald-400 animate-pulse" />
                  </div>
                </div>
                <div>
                  <h3 className="font-extrabold text-sm text-slate-100">Erick 營運長</h3>
                  <p className="text-[10px] text-amber-400 font-bold uppercase tracking-wider mt-0.5">團隊總指揮 (COO)</p>
                </div>
              </div>

              <div className="border-t border-slate-800/80 my-3" />

              {/* Expert Team Stats */}
              <div className="space-y-2.5">
                <h4 className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  直轄 AI 專家團隊
                </h4>
                <ExpertTeamList onPick={() => setActiveTab("board")} />
              </div>
            </div>
          </div>

          {/* Sidebar Footer */}
          <div className="space-y-2 mt-auto">
            <Link href="/knowledge-import" className="flex items-center gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/10 px-3 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/15">
              <BookOpen className="h-4 w-4" />知識庫匯入
            </Link>
            <Link href="/structure-check" className="flex items-center gap-2 rounded-xl border border-violet-500/25 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-200 transition active:scale-95 hover:bg-violet-500/15">
              <BookOpen className="h-4 w-4" />流量結構對照檢視
            </Link>
            <Link href="/wechat" className="flex items-center gap-2 rounded-xl border border-teal-500/25 bg-teal-500/10 px-3 py-2 text-xs font-semibold text-teal-200 transition active:scale-95 hover:bg-teal-500/15">
              <BookOpen className="h-4 w-4" />和频共振服务号
            </Link>
            <div className="flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 bg-slate-950/30 border border-slate-850 rounded-xl">
              <Network className="w-3.5 h-3.5 text-slate-500" />
              <div className="truncate">
                <span className="block text-[8px] text-slate-600 font-bold uppercase">當前領域</span>
                <span className="block font-semibold text-slate-300 text-[10px] truncate">{activeBrandName}</span>
              </div>
            </div>
            <p className="text-[9px] text-slate-600 text-center font-semibold uppercase tracking-wider">
              AI Team Dashboard v1.0
            </p>
          </div>
        </div>

        {/* Center Column (ChatBox) */}
        <div className={`flex-1 lg:w-2/5 h-full min-h-0 flex flex-col ${activeTab === "chat" ? "flex" : "hidden lg:flex"}`}>
          <ChatBox 
            activeBrandId={resolvedBrandId} 
            activeBrandName={activeBrandName} 
            aiProvider={aiProvider}
          />
        </div>

        {/* Right Column (WorkspaceBoard) */}
        <div className={`flex-1 lg:w-2/5 h-full min-h-0 flex flex-col ${activeTab === "board" ? "flex" : "hidden lg:flex"}`}>
          <WorkspaceBoard 
            activeBrandId={resolvedBrandId} 
            aiProvider={aiProvider}
          />
        </div>
      </div>

      <MobileBottomNav
        activeTab={activeTab}
        onChange={setActiveTab}
        onOpenMore={() => setIsDrawerOpen(true)}
      />
    </main>
  );
}
