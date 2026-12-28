"use client";

import type { SVGProps } from "react";

export interface IconProps extends SVGProps<SVGSVGElement> {
  filled?: boolean;
}

function baseProps(props: IconProps) {
  const { className = "h-4 w-4", filled: _filled, ...rest } = props;
  void _filled;
  return {
    viewBox: "0 0 20 20",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.65,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    className,
    ...rest,
  };
}

export function MailIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="2.5" y="4.25" width="15" height="11.5" rx="2.5" />
      <path d="M3.5 5.75L10 10.75L16.5 5.75" />
    </svg>
  );
}

export function MailOpenIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M2.75 7.75V14.25C2.75 15.35 3.65 16.25 4.75 16.25H15.25C16.35 16.25 17.25 15.35 17.25 14.25V7.75L10 3.25L2.75 7.75Z" />
      <path d="M3.25 8L10 12.25L16.75 8" />
    </svg>
  );
}

export function InboxIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4.25 3.5H15.75L17.5 11.25V14.75C17.5 15.72 16.72 16.5 15.75 16.5H4.25C3.28 16.5 2.5 15.72 2.5 14.75V11.25L4.25 3.5Z" />
      <path d="M2.75 11.25H6.75L7.85 13.25H12.15L13.25 11.25H17.25" />
    </svg>
  );
}

export function StarIcon({ filled = false, ...props }: IconProps) {
  return (
    <svg
      {...baseProps(props)}
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "currentColor" : "currentColor"}
    >
      <path d="M10 2.6L12.25 7.15L17.25 7.88L13.62 11.42L14.48 16.4L10 14.05L5.52 16.4L6.38 11.42L2.75 7.88L7.75 7.15L10 2.6Z" />
    </svg>
  );
}

export function SendIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M17.25 2.75L9.25 10.75" />
      <path d="M17.25 2.75L12 17.25L9.25 10.75L2.75 8L17.25 2.75Z" />
    </svg>
  );
}

export function ComposeIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10.5 3.75H5.25C4.01 3.75 3 4.76 3 6V14.75C3 15.99 4.01 17 5.25 17H14C15.24 17 16.25 15.99 16.25 14.75V9.5" />
      <path d="M15.15 2.95C15.73 2.37 16.67 2.37 17.25 2.95C17.83 3.53 17.83 4.47 17.25 5.05L9.75 12.55L7 13.25L7.7 10.5L15.15 2.95Z" />
    </svg>
  );
}

export function ArchiveIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="2.5" y="3.5" width="15" height="3.75" rx="1.25" />
      <path d="M3.75 7.25V14.75C3.75 15.72 4.53 16.5 5.5 16.5H14.5C15.47 16.5 16.25 15.72 16.25 14.75V7.25" />
      <path d="M8 10.75H12" />
    </svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M3.5 5.5H16.5" />
      <path d="M7.25 5.5V4C7.25 3.45 7.7 3 8.25 3H11.75C12.3 3 12.75 3.45 12.75 4V5.5" />
      <path d="M5 5.5L5.85 15.25C5.93 16.1 6.64 16.75 7.5 16.75H12.5C13.36 16.75 14.07 16.1 14.15 15.25L15 5.5" />
      <path d="M8.5 8.75V13.5" />
      <path d="M11.5 8.75V13.5" />
    </svg>
  );
}

export function PaperclipIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M14.75 9.25L8.9 15.1C7.43 16.57 5.05 16.57 3.58 15.1C2.11 13.63 2.11 11.25 3.58 9.78L10.35 3.01C11.35 2.01 12.97 2.01 13.97 3.01C14.97 4.01 14.97 5.63 13.97 6.63L7.55 13.05C7.05 13.55 6.24 13.55 5.74 13.05C5.24 12.55 5.24 11.74 5.74 11.24L11.5 5.5" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="8.75" cy="8.75" r="5.5" />
      <path d="M12.75 12.75L16.75 16.75" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M16.5 9.75C16.5 13.48 13.48 16.5 9.75 16.5C6.02 16.5 3 13.48 3 9.75C3 6.02 6.02 3 9.75 3C12.22 3 14.38 4.32 15.55 6.3" />
      <path d="M16.25 3.25V6.75H12.75" />
    </svg>
  );
}

export function SettingsIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="10" cy="10" r="2.65" />
      <path d="M10 2.5V4.15M10 15.85V17.5M2.5 10H4.15M15.85 10H17.5M4.7 4.7L5.85 5.85M14.15 14.15L15.3 15.3M15.3 4.7L14.15 5.85M5.85 14.15L4.7 15.3" />
      <circle cx="10" cy="10" r="5.6" strokeDasharray="2.1 2.25" />
    </svg>
  );
}

export function PaletteIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 2.75C5.86 2.75 2.5 6 2.5 10C2.5 14 5.75 17.25 9.75 17.25C10.95 17.25 11.75 16.45 11.75 15.4C11.75 14.9 11.55 14.48 11.3 14.15C11.02 13.78 10.85 13.38 10.85 12.9C10.85 12 11.58 11.25 12.5 11.25H14.5C16.16 11.25 17.5 9.91 17.5 8.25C17.5 5.05 14.14 2.75 10 2.75Z" />
      <circle cx="6.25" cy="9.25" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="8.25" cy="6.25" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="12" cy="6.25" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="14.25" cy="8.5" r="0.85" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="10" cy="10" r="3.4" />
      <path d="M10 2.5V4M10 16V17.5M2.5 10H4M16 10H17.5M4.7 4.7L5.75 5.75M14.25 14.25L15.3 15.3M15.3 4.7L14.25 5.75M5.75 14.25L4.7 15.3" />
    </svg>
  );
}

export function MoonIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M15.75 11.85C14.72 12.27 13.59 12.5 12.4 12.5C8.59 12.5 5.5 9.41 5.5 5.6C5.5 4.41 5.8 3.29 6.33 2.31C3.92 3.35 2.25 5.74 2.25 8.53C2.25 12.26 5.27 15.28 9 15.28C12.2 15.28 14.88 13.06 15.75 11.85Z" />
      <path d="M15.5 4V6.2M14.4 5.1H16.6" />
    </svg>
  );
}

export function GlobeIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="10" cy="10" r="7" />
      <ellipse cx="10" cy="10" rx="3.1" ry="7" />
      <path d="M3.4 7.75H16.6M3.4 12.25H16.6" />
    </svg>
  );
}

export function KeyboardIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="2.25" y="4.75" width="15.5" height="10.5" rx="2.25" />
      <path d="M5.5 8.25H6.25M8.5 8.25H9.25M11.5 8.25H12.25M14.25 8.25H14.75M5.5 10.75H6.25M8.5 10.75H9.25M11.5 10.75H12.25M14.25 10.75H14.75M6.75 13H13.25" />
    </svg>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="4" y="8.75" width="12" height="8" rx="2" />
      <path d="M6.75 8.75V6.25C6.75 4.46 8.21 3 10 3C11.79 3 13.25 4.46 13.25 6.25V8.75" />
    </svg>
  );
}

export function ShieldCheckIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 2.5L16.25 5V9.65C16.25 13.65 13.58 16.45 10 17.5C6.42 16.45 3.75 13.65 3.75 9.65V5L10 2.5Z" />
      <path d="M7.35 10.1L9.2 11.95L12.85 8.25" />
    </svg>
  );
}

export function ShieldAlertIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 2.5L16.25 5V9.65C16.25 13.65 13.58 16.45 10 17.5C6.42 16.45 3.75 13.65 3.75 9.65V5L10 2.5Z" />
      <path d="M10 6.75V10.5" />
      <circle cx="10" cy="13.25" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AlertTriangleIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M8.65 3.75L2.65 14.35C2.05 15.4 2.81 16.75 4.02 16.75H15.98C17.19 16.75 17.95 15.4 17.35 14.35L11.35 3.75C10.75 2.68 9.25 2.68 8.65 3.75Z" />
      <path d="M10 7.5V11.25" />
      <circle cx="10" cy="13.75" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function CheckCircleIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="10" cy="10" r="7" />
      <path d="M7.1 10.2L9.1 12.2L13.1 8" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4.25 10.5L8.15 14.25L15.75 5.75" />
    </svg>
  );
}

export function CheckSquareIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="3" y="3" width="14" height="14" rx="3.25" fill="currentColor" fillOpacity="0.14" />
      <path d="M6.75 10.25L9 12.5L13.5 7.75" />
    </svg>
  );
}

export function SquareIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="3" y="3" width="14" height="14" rx="3.25" />
    </svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5.25 7.75L10 12.5L14.75 7.75" />
    </svg>
  );
}

export function ChevronUpIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5.25 12.25L10 7.5L14.75 12.25" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5.25 5.25L14.75 14.75M14.75 5.25L5.25 14.75" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 4V16M4 10H16" />
    </svg>
  );
}

export function UserIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="10" cy="6.75" r="3" />
      <path d="M4.25 16.5C4.75 13.7 7.1 12 10 12C12.9 12 15.25 13.7 15.75 16.5" />
    </svg>
  );
}

export function LogOutIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M8.5 3.5H5C3.9 3.5 3 4.4 3 5.5V14.5C3 15.6 3.9 16.5 5 16.5H8.5" />
      <path d="M13 6.75L16.5 10L13 13.25" />
      <path d="M7.5 10H16.25" />
    </svg>
  );
}

export function EyeIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M2.25 10C3.85 6.85 6.7 5 10 5C13.3 5 16.15 6.85 17.75 10C16.15 13.15 13.3 15 10 15C6.7 15 3.85 13.15 2.25 10Z" />
      <circle cx="10" cy="10" r="2.25" />
    </svg>
  );
}

export function EyeOffIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M3.25 3.25L16.75 16.75" />
      <path d="M8.45 5.2C8.95 5.07 9.47 5 10 5C13.3 5 16.15 6.85 17.75 10C17.07 11.35 16.15 12.48 15.05 13.33" />
      <path d="M5.55 6.2C4.2 7.18 3.07 8.47 2.25 10C3.85 13.15 6.7 15 10 15C11.1 15 12.14 14.79 13.1 14.4" />
      <path d="M8.65 8.65C8.24 9.06 8 9.6 8 10.2C8 11.3 8.9 12.2 10 12.2C10.6 12.2 11.14 11.96 11.55 11.55" />
    </svg>
  );
}

export function DownloadIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 3.25V12.5" />
      <path d="M6.5 9.25L10 12.75L13.5 9.25" />
      <path d="M3.5 14V15C3.5 15.97 4.28 16.75 5.25 16.75H14.75C15.72 16.75 16.5 15.97 16.5 15V14" />
    </svg>
  );
}

export function ReplyIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M7.5 5.25L3.25 9.25L7.5 13.25" />
      <path d="M3.75 9.25H11.5C14.4 9.25 16.75 11.45 16.75 14.25V15.5" />
    </svg>
  );
}

export function ReplyAllIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M6 5.5L2.25 9.25L6 13" />
      <path d="M9.5 5.5L5.75 9.25L9.5 13" />
      <path d="M6.25 9.25H12.25C14.87 9.25 17 11.35 17 13.95V15.25" />
    </svg>
  );
}

export function CodeIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M6.5 6.5L3 10L6.5 13.5" />
      <path d="M13.5 6.5L17 10L13.5 13.5" />
      <path d="M11.15 4.75L8.85 15.25" />
    </svg>
  );
}

export function FileTextIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5.5 2.75H11.75L15.25 6.25V15.5C15.25 16.47 14.47 17.25 13.5 17.25H5.5C4.53 17.25 3.75 16.47 3.75 15.5V4.5C3.75 3.53 4.53 2.75 5.5 2.75Z" />
      <path d="M11.5 2.75V6.5H15.25" />
      <path d="M6.75 9.75H12.25M6.75 12.75H10.5" />
    </svg>
  );
}

export function SlidersIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M3.25 5.75H16.75M3.25 10H16.75M3.25 14.25H16.75" />
      <circle cx="7" cy="5.75" r="1.5" fill="var(--md-surface, #ffffff)" />
      <circle cx="13" cy="10" r="1.5" fill="var(--md-surface, #ffffff)" />
      <circle cx="8.5" cy="14.25" r="1.5" fill="var(--md-surface, #ffffff)" />
    </svg>
  );
}

export function InfoCircleIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9.25V13.75" />
      <circle cx="10" cy="6.65" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12.25 4.75L7 10L12.25 15.25" />
    </svg>
  );
}

export function MenuIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M3.25 5.5H16.75M3.25 10H16.75M3.25 14.5H16.75" />
    </svg>
  );
}

export function ReceiptIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M4.5 3.25H15.5V16.75L13.25 15.25L11.5 16.75L10 15.25L8.5 16.75L6.75 15.25L4.5 16.75V3.25Z" />
      <path d="M7.25 7.25H12.75M7.25 10.25H12.75M7.25 13H10.25" />
    </svg>
  );
}

export function UploadCloudIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M6.25 15.25H5.25C3.73 15.25 2.5 14.02 2.5 12.5C2.5 11.12 3.51 9.98 4.84 9.78C5.3 7.21 7.55 5.25 10.25 5.25C13.29 5.25 15.75 7.71 15.75 10.75V10.85C16.75 11.16 17.5 12.09 17.5 13.2C17.5 14.45 16.49 15.25 15.25 15.25H13.75" />
      <path d="M10 17V10.25" />
      <path d="M7.5 12.5L10 10L12.5 12.5" />
    </svg>
  );
}

export function LoaderIcon({ className = "h-4 w-4", ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      aria-hidden="true"
      className={`animate-spin ${className}`}
      {...props}
    >
      <circle cx="10" cy="10" r="6.75" strokeOpacity="0.22" />
      <path d="M10 3.25C13.73 3.25 16.75 6.27 16.75 10" />
    </svg>
  );
}

export function ForwardIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M12.5 5.25L16.75 9.25L12.5 13.25" />
      <path d="M16.25 9.25H8.5C5.6 9.25 3.25 11.45 3.25 14.25V15.5" />
    </svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6V10.25L12.75 12" />
    </svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M2.75 5.5C2.75 4.53 3.53 3.75 4.5 3.75H7.8L9.35 5.5H15.5C16.47 5.5 17.25 6.28 17.25 7.25V14.5C17.25 15.47 16.47 16.25 15.5 16.25H4.5C3.53 16.25 2.75 15.47 2.75 14.5V5.5Z" />
    </svg>
  );
}

export function FilterIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M3.25 4.5H16.75L11.75 10.5V15.25L8.25 16.75V10.5L3.25 4.5Z" />
    </svg>
  );
}

export function BellIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5.5 8.5C5.5 6 7.5 4 10 4C12.5 4 14.5 6 14.5 8.5V12.5L16.25 14.5H3.75L5.5 12.5V8.5Z" />
      <path d="M8.5 15.5C8.85 16.3 9.4 16.75 10 16.75C10.6 16.75 11.15 16.3 11.5 15.5" />
    </svg>
  );
}

export function BellOffIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M5.5 8.5C5.5 6 7.5 4 10 4C12.5 4 14.5 6 14.5 8.5V12.5L16.25 14.5H3.75L5.5 12.5V8.5Z" />
      <path d="M8.5 15.5C8.85 16.3 9.4 16.75 10 16.75C10.6 16.75 11.15 16.3 11.5 15.5" />
    </svg>
  );
}

export function CalendarIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="3" y="4.25" width="14" height="12.5" rx="2.25" />
      <path d="M6.5 2.75V5.5M13.5 2.75V5.5M3.25 8.25H16.75" />
    </svg>
  );
}

export function HardDriveIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <rect x="2.75" y="4.25" width="14.5" height="11.5" rx="2.25" />
      <path d="M3.25 11.25H16.75" />
      <circle cx="13.5" cy="13.5" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function LayersIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 3L17 6.5L10 10L3 6.5L10 3Z" />
      <path d="M3 10L10 13.5L17 10" />
      <path d="M3 13.5L10 17L17 13.5" />
    </svg>
  );
}

export function MapPinIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M10 17.25C10 17.25 15.25 12.6 15.25 8.5C15.25 5.6 12.9 3.25 10 3.25C7.1 3.25 4.75 5.6 4.75 8.5C4.75 12.6 10 17.25 10 17.25Z" />
      <circle cx="10" cy="8.5" r="1.9" />
    </svg>
  );
}

export function JunkIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <path d="M7.1 2.75H12.9L17.25 7.1V12.9L12.9 17.25H7.1L2.75 12.9V7.1L7.1 2.75Z" />
      <path d="M10 6.4V10.6" />
      <circle cx="10" cy="13.55" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function MoreHorizontalIcon(props: IconProps) {
  return (
    <svg {...baseProps(props)}>
      <circle cx="4.75" cy="10" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="10" cy="10" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="15.25" cy="10" r="1.25" fill="currentColor" stroke="none" />
    </svg>
  );
}
