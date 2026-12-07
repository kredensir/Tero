param([int]$X, [int]$Y, [switch]$Double)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MouseTool {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  public const uint LEFTDOWN = 0x02;
  public const uint LEFTUP = 0x04;
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(80);
    mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
    System.Threading.Thread.Sleep(60);
    mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
  }
}
"@
[MouseTool]::Click($X, $Y)
if ($Double) { Start-Sleep -Milliseconds 120; [MouseTool]::Click($X, $Y) }
