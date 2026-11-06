# Local kernel snapshot: avoid a potentially blocking CIM/RPC query in watchdogs.
if (-not ('AirGpuCompileMemory' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class AirGpuCompileMemory {
    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatus {
        public uint length, load;
        public ulong totalPhysical, availablePhysical, totalPageFile, availablePageFile;
        public ulong totalVirtual, availableVirtual, availableExtendedVirtual;
    }
    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
    public static ulong AvailablePhysical() {
        var status = new MemoryStatus();
        status.length = (uint)Marshal.SizeOf(typeof(MemoryStatus));
        if (!GlobalMemoryStatusEx(ref status)) throw new Win32Exception(Marshal.GetLastWin32Error());
        return status.availablePhysical;
    }
}
'@
}
function Get-AirAvailablePhysicalMemory {
    return [AirGpuCompileMemory]::AvailablePhysical()
}
