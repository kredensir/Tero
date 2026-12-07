param([int]$Width = 900, [int]$Height = 600, [int]$X = 20, [int]$Y = 20)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinTool {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public const int SW_RESTORE = 9;
  public const uint SWP_NOZORDER = 0x0004;
  public static void Resize(IntPtr hWnd, int x, int y, int w, int h) {
    ShowWindow(hWnd, SW_RESTORE);
    SetWindowPos(hWnd, IntPtr.Zero, x, y, w, h, SWP_NOZORDER);
    SetForegroundWindow(hWnd);
  }
}
"@
$p = Get-Process tero -ErrorAction Stop | Select-Object -First 1
[WinTool]::Resize($p.MainWindowHandle, $X, $Y, $Width, $Height)
