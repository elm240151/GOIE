// 角色头像组件：支持皮肤头像三级回落（皮肤图 -> 默认图 -> 首字色盘占位）。
import { memo, useEffect, useState } from 'react';
import type { RoleDef } from '@gdys/shared';
import { getRoleSkinId, loadSkins, useSkins } from '../skins';
import { FENG_YE_CI_CONFIG, isFengYeCiSkin, type FengYeCiForm } from '../skinConfigs/doggieFengYeCi';
import { MU_YUN_YAO_CONFIG, isMuYunYaoSkin } from '../skinConfigs/juyuanMuYunYao';
import { FengYeCiPortraitFallback } from './WushuangShowcase';
import { MuYunYaoPortraitFallback } from './MuYunYaoShowcase';

interface Props {
  role: Pick<RoleDef, 'id' | 'name'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  /** 可选指定皮肤 ID；未传则读取当前全局配置 */
  skinId?: string;
  /** 可选指定头像框 ID；未传则读取当前全局配置 */
  frameId?: string;
  /** 修勾《枫夜辞》局内破框双形态立绘：传入后取消 overflow: hidden，光环与逆光发梢自然溢出 15%-20% */
  fengYeCiForm?: FengYeCiForm;
  /** 修勾《枫夜辞》局外图鉴/房间座位双形态轮播预览（平滑交叉淡入淡出，保持圆形头像轮廓） */
  fengYeCiPreviewForm?: FengYeCiForm;
  /** 巨渊《牧云谣》局内破框动态头像与专属蕾丝藤蔓头像框 */
  muYunYaoBreakout?: boolean;
  /** 巨渊【晋升】常驻激活态（手牌 ≥ 7 张）：头像外圈亮起晴窗暖金光环 */
  jinShengActive?: boolean;
}

/** 现代低饱和粉彩色盘（零绿色） */
const TONES = ['tone-blue', 'tone-indigo', 'tone-lavender', 'tone-rose', 'tone-amber', 'tone-slate'] as const;
/** 每次打开/刷新页面生成唯一版本号，强制绕过浏览器曾存下的旧图强缓存 */
const AVATAR_SESSION_V = Date.now();
/** 缓存已确认加载失败的完整 URL，避免切换筛选或重渲染时反复请求 404 */
const failedUrls = new Set<string>();
const preloadedUrls = new Set<string>();

function resolveSkinAvatarUrl(roleId: string, skinId: string): string {
  if (isFengYeCiSkin(roleId, skinId)) {
    return `${FENG_YE_CI_CONFIG.forms.A.portraitImage}?v=${AVATAR_SESSION_V}`;
  }
  if (isMuYunYaoSkin(roleId, skinId)) {
    return `${MU_YUN_YAO_CONFIG.assets.portraitImage}?v=${AVATAR_SESSION_V}`;
  }
  return `/avatars/skins/${roleId}/${skinId}.png?v=${AVATAR_SESSION_V}`;
}

/** 静默预加载同角色其他形态头像，切换形态滑动时零闪白 */
export function preloadRoleAvatars(roleIds: readonly string[]): void {
  if (typeof Image === 'undefined') return;
  const loadout = loadSkins();
  for (const id of roleIds) {
    const urls: string[] = [];
    const skinId = getRoleSkinId(id, loadout);
    if (skinId && skinId !== 'default') {
      urls.push(resolveSkinAvatarUrl(id, skinId));
      if (isFengYeCiSkin(id, skinId)) {
        urls.push(`${FENG_YE_CI_CONFIG.forms.B.portraitImage}?v=${AVATAR_SESSION_V}`);
      }
    }
    urls.push(`/avatars/${id}.png?v=${AVATAR_SESSION_V}`);
    for (const url of urls) {
      if (preloadedUrls.has(url) || failedUrls.has(url)) continue;
      preloadedUrls.add(url);
      const img = new Image();
      img.onerror = () => {
        failedUrls.add(url);
      };
      img.src = url;
    }
  }
}

function toneOf(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return TONES[h % TONES.length]!;
}

/** 去掉「第X席 」前缀后取首字 */
export function roleInitial(name: string): string {
  const clean = name.replace(/^第.{1,2}席\s*/, '').trim();
  return (clean || name).slice(0, 1);
}

type Tier = 'skin' | 'default' | 'fallback';

function resolveInitialTier(roleId: string, skinId: string | undefined): Tier {
  if (skinId && skinId !== 'default') {
    const skinUrl = resolveSkinAvatarUrl(roleId, skinId);
    if (!failedUrls.has(skinUrl)) return 'skin';
  }
  const defaultUrl = `/avatars/${roleId}.png?v=${AVATAR_SESSION_V}`;
  if (!failedUrls.has(defaultUrl)) return 'default';
  return 'fallback';
}

export default memo(function RoleAvatar({
  role,
  size = 'md',
  className = '',
  skinId,
  frameId,
  fengYeCiForm,
  fengYeCiPreviewForm,
  muYunYaoBreakout,
  jinShengActive,
}: Props) {
  const skins = useSkins();
  const activeSkinId = skinId ?? getRoleSkinId(role.id, skins);
  const activeFrameId = frameId ?? skins.avatarFrame;
  const isFycSkin = isFengYeCiSkin(role.id, activeSkinId);
  const isFycBreakout = Boolean(fengYeCiForm && isFycSkin);
  const fycPortraitSrc = fengYeCiForm ? FENG_YE_CI_CONFIG.forms[fengYeCiForm].portraitImage : '';
  const [fycImgFailed, setFycImgFailed] = useState<boolean>(() => (fycPortraitSrc ? failedUrls.has(fycPortraitSrc) : false));

  const isMyySkin = isMuYunYaoSkin(role.id, activeSkinId);
  const isMyyBreakout = Boolean(muYunYaoBreakout && isMyySkin);
  const myyPortraitSrc = MU_YUN_YAO_CONFIG.assets.portraitImage;
  const myyPosterSrc = MU_YUN_YAO_CONFIG.assets.posterImage;
  const [myyImgTier, setMyyImgTier] = useState<'portrait' | 'poster' | 'fallback'>(() =>
    !failedUrls.has(myyPortraitSrc) ? 'portrait' : !failedUrls.has(myyPosterSrc) ? 'poster' : 'fallback',
  );

  useEffect(() => {
    setFycImgFailed(fycPortraitSrc ? failedUrls.has(fycPortraitSrc) : false);
  }, [fycPortraitSrc]);

  useEffect(() => {
    setMyyImgTier(!failedUrls.has(myyPortraitSrc) ? 'portrait' : !failedUrls.has(myyPosterSrc) ? 'poster' : 'fallback');
  }, [myyPortraitSrc, myyPosterSrc]);

  const [tier, setTier] = useState<Tier>(() => resolveInitialTier(role.id, activeSkinId));

  useEffect(() => {
    setTier(resolveInitialTier(role.id, activeSkinId));
  }, [role.id, activeSkinId]);

  if (isFycBreakout && fengYeCiForm) {
    return (
      <div
        className={`role-avatar role-avatar-${size} is-fyc-breakout is-fyc-form-${fengYeCiForm} ${className}`.trim()}
        data-avatar-frame={activeFrameId}
        data-fyc-form={fengYeCiForm}
        aria-hidden="true"
      >
        <div className="fyc-breakout-ring">
          <div className="fyc-breakout-ring-inner">
            {!fycImgFailed ? (
              <img
                src={`${fycPortraitSrc}?v=${AVATAR_SESSION_V}`}
                alt={role.name}
                className="fyc-breakout-portrait"
                onError={() => {
                  failedUrls.add(fycPortraitSrc);
                  setFycImgFailed(true);
                }}
              />
            ) : (
              <FengYeCiPortraitFallback form={fengYeCiForm} />
            )}
          </div>
        </div>
        {/* 溢出边框 15%-20% 的双形态光环/星雨/红枫破框饰件，既适配全底方图又保留无双限定破框气场 */}
        <svg viewBox="0 0 120 124" className="fyc-breakout-accent" aria-hidden="true">
          {fengYeCiForm === 'A' ? (
            <>
              <ellipse cx="64" cy="14" rx="34" ry="7.5" transform="rotate(10 64 14)" fill="none" stroke="#e4f7ff" strokeWidth="2.1" />
              <ellipse cx="64" cy="14" rx="42" ry="10" transform="rotate(10 64 14)" fill="none" stroke="#4ea8de" strokeWidth="0.9" opacity="0.72" />
              <line x1="12" y1="8" x2="12" y2="30" stroke="#d9f2ff" strokeWidth="1.25" strokeLinecap="round" opacity="0.88" />
              <line x1="108" y1="16" x2="108" y2="38" stroke="#4ea8de" strokeWidth="1.25" strokeLinecap="round" opacity="0.82" />
              <circle cx="12" cy="30" r="1.8" fill="#ffffff" />
              <circle cx="108" cy="38" r="1.6" fill="#d9f2ff" />
            </>
          ) : (
            <>
              <ellipse cx="60" cy="14" rx="34" ry="7.5" fill="none" stroke="#ffe4b8" strokeWidth="2.1" />
              <ellipse cx="60" cy="14" rx="42" ry="10" fill="none" stroke="#e9c46a" strokeWidth="0.9" opacity="0.76" />
              <path
                transform="translate(16, 26) rotate(-24) scale(0.42)"
                fill="#d63638"
                stroke="#ffe8be"
                strokeWidth="1"
                d="M 0,12 C 0.5,8 0.7,4.5 1.1,2.2 C 4,4.6 8.4,5.8 11.4,4.6 C 8.4,2.8 6.8,1 6,-0.4 C 10.6,-0.7 15.2,-3.2 17.5,-6.4 C 13.4,-6 9.8,-5 7.2,-3.8 C 10,-8.4 11.8,-13.6 11.4,-18 C 8.2,-14.8 5.6,-11.2 3.8,-8.4 C 3.6,-14.2 2.1,-20 0,-23.5 C -2.1,-20 -3.6,-14.2 -3.8,-8.4 C -5.6,-11.2 -8.2,-14.8 -11.4,-18 C -11.8,-13.6 -10,-8.4 -7.2,-3.8 C -9.8,-5 -13.4,-6 -17.5,-6.4 C -15.2,-3.2 -10.6,-0.7 -6,-0.4 C -6.8,1 -8.4,2.8 -11.4,4.6 C -8.4,5.8 -4,4.6 -1.1,2.2 C -0.7,4.5 -0.5,8 0,12 Z"
              />
              <path
                transform="translate(105, 22) rotate(28) scale(0.36)"
                fill="#e9c46a"
                stroke="#fff4dc"
                strokeWidth="1"
                d="M 0,12 C 0.5,8 0.7,4.5 1.1,2.2 C 4,4.6 8.4,5.8 11.4,4.6 C 8.4,2.8 6.8,1 6,-0.4 C 10.6,-0.7 15.2,-3.2 17.5,-6.4 C 13.4,-6 9.8,-5 7.2,-3.8 C 10,-8.4 11.8,-13.6 11.4,-18 C 8.2,-14.8 5.6,-11.2 3.8,-8.4 C 3.6,-14.2 2.1,-20 0,-23.5 C -2.1,-20 -3.6,-14.2 -3.8,-8.4 C -5.6,-11.2 -8.2,-14.8 -11.4,-18 C -11.8,-13.6 -10,-8.4 -7.2,-3.8 C -9.8,-5 -13.4,-6 -17.5,-6.4 C -15.2,-3.2 -10.6,-0.7 -6,-0.4 C -6.8,1 -8.4,2.8 -11.4,4.6 C -8.4,5.8 -4,4.6 -1.1,2.2 C -0.7,4.5 -0.5,8 0,12 Z"
              />
            </>
          )}
        </svg>
      </div>
    );
  }

  if (isMyyBreakout) {
    const myyActiveSrc = myyImgTier === 'portrait' ? myyPortraitSrc : myyImgTier === 'poster' ? myyPosterSrc : '';
    return (
      <div
        className={`role-avatar role-avatar-${size} is-myy-breakout${jinShengActive ? ' is-myy-jinsheng' : ''} ${className}`.trim()}
        data-avatar-frame={activeFrameId}
        aria-hidden="true"
      >
        <div className="myy-breakout-ring">
          <div className="myy-breakout-ring-inner">
            {myyActiveSrc ? (
              <img
                src={`${myyActiveSrc}?v=${AVATAR_SESSION_V}`}
                alt={role.name}
                className="myy-breakout-portrait"
                onError={() => {
                  failedUrls.add(myyActiveSrc);
                  if (myyImgTier === 'portrait' && !failedUrls.has(myyPosterSrc)) {
                    setMyyImgTier('poster');
                  } else {
                    setMyyImgTier('fallback');
                  }
                }}
              />
            ) : (
              <MuYunYaoPortraitFallback />
            )}
          </div>
        </div>
        {/* 奶油白蕾丝 + 香槟金细藤蔓 + 底部小羊角/草莓挂饰 + 溢出边框的发光彩蝶、书页与草莓花瓣 */}
        <svg viewBox="0 0 120 124" className="myy-breakout-frame-svg" aria-hidden="true">
          {/* 奶油白蕾丝虚环 */}
          <circle cx="60" cy="62" r="51" fill="none" stroke="#fdf8f2" strokeWidth="1.5" strokeDasharray="2.5 3.5" opacity="0.86" />
          {/* 香槟金细藤蔓 */}
          <path d="M16 42 C12 24 24 14 42 13 M104 42 C108 24 96 14 78 13" fill="none" stroke="#e6c280" strokeWidth="1.35" strokeLinecap="round" />
          {/* 顶部碎花头巾微光丝带 */}
          <path d="M40 12 Q60 4 80 12" fill="none" stroke="#fdf8f2" strokeWidth="1.6" strokeLinecap="round" opacity="0.88" />
          {/* 右上溢出发光彩蝶 */}
          <g className="myy-avatar-butterfly" transform="translate(103 20) rotate(18)">
            <path d="M0 0 C-7 -8 -13 -1 -5 4 C-9 9 -3 11 0 4 C3 11 9 9 5 4 C13 -1 7 -8 0 0 Z" fill="#c6a8ff" fillOpacity="0.92" stroke="#fdf8f2" strokeWidth="0.7" />
          </g>
          {/* 左上溢出飘落书页残影 */}
          <g className="myy-avatar-page" transform="translate(13 24) rotate(-22)">
            <path d="M-6 -4 Q0 -7 6 -4 L5 5 Q0 2 -5 5 Z" fill="#fdf8f2" fillOpacity="0.88" stroke="#e6c280" strokeWidth="0.8" />
          </g>
          {/* 左侧草莓花瓣 */}
          <path d="M10 82 C15 78 18 84 12 89 C7 86 7 83 10 82 Z" fill="#d95358" fillOpacity="0.86" />
          {/* 底部小羊角与草莓挂饰 */}
          <g transform="translate(60 113)">
            <path d="M-8 -1 C-16 -6 -20 1 -13 5 C-10 6 -7 4 -8 2" fill="none" stroke="#e6c280" strokeWidth="1.7" strokeLinecap="round" />
            <path d="M8 -1 C16 -6 20 1 13 5 C10 6 7 4 8 2" fill="none" stroke="#e6c280" strokeWidth="1.7" strokeLinecap="round" />
            <circle cx="0" cy="2" r="5.2" fill="#d95358" stroke="#fdf8f2" strokeWidth="1" />
            <path d="M-3.5 -2.5 C-1 -5 1 -5 3.5 -2.5" fill="none" stroke="#7fb586" strokeWidth="1.4" strokeLinecap="round" />
          </g>
        </svg>
      </div>
    );
  }

  if (isFycSkin && fengYeCiPreviewForm && !isFycBreakout) {
    return (
      <div
        className={`role-avatar role-avatar-${size} is-fyc-preview is-fyc-form-${fengYeCiPreviewForm} ${className}`.trim()}
        data-avatar-frame={activeFrameId}
        data-fyc-form={fengYeCiPreviewForm}
        aria-hidden="true"
      >
        <img
          src={`${FENG_YE_CI_CONFIG.forms.A.portraitImage}?v=${AVATAR_SESSION_V}`}
          alt={role.name}
          className={`role-avatar-img fyc-preview-layer is-a${fengYeCiPreviewForm === 'A' ? ' is-shown' : ''}`}
          decoding="async"
        />
        <img
          src={`${FENG_YE_CI_CONFIG.forms.B.portraitImage}?v=${AVATAR_SESSION_V}`}
          alt={role.name}
          className={`role-avatar-img fyc-preview-layer is-b${fengYeCiPreviewForm === 'B' ? ' is-shown' : ''}`}
          decoding="async"
        />
      </div>
    );
  }

  const tone = toneOf(role.id);
  const src =
    tier === 'skin' && activeSkinId
      ? resolveSkinAvatarUrl(role.id, activeSkinId)
      : `/avatars/${role.id}.png?v=${AVATAR_SESSION_V}`;

  return (
    <div
      className={`role-avatar role-avatar-${size} ${tone} ${className}`.trim()}
      data-avatar-frame={activeFrameId}
      aria-hidden="true"
    >
      {tier !== 'fallback' ? (
        <img
          src={src}
          alt={role.name}
          className="role-avatar-img"
          loading="lazy"
          decoding="async"
          onError={() => {
            failedUrls.add(src);
            if (tier === 'skin') {
              const defaultUrl = `/avatars/${role.id}.png?v=${AVATAR_SESSION_V}`;
              setTier(failedUrls.has(defaultUrl) ? 'fallback' : 'default');
            } else {
              setTier('fallback');
            }
          }}
        />
      ) : (
        <span className="role-avatar-fallback">{roleInitial(role.name)}</span>
      )}
    </div>
  );
});
