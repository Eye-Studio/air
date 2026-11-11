# The job owns only this profiler and descendants, including an orphaned target.
if (-not ('AirOwnedProfilerJob' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public sealed class AirOwnedProfilerJob : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Basic {
        public long User, JobUser; public uint Flags;
        public UIntPtr Min, Max; public uint Processes; public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct IO { public ulong A,B,C,D,E,F; }
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public Basic Basic; public IO IO; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits info, uint bytes);
    [StructLayout(LayoutKind.Sequential)] struct Security {
        public int Size; public IntPtr Descriptor; public int Inherit;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
        public int Size; public string Reserved, Desktop, Title;
        public uint X,Y,Width,Height,XChars,YChars,Fill,Flags;
        public ushort Show, ReservedBytes; public IntPtr ReservedData, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedStartup { public Startup Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint Id, ThreadId; }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern IntPtr CreateFile(string path, uint access, uint share, ref Security security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, uint flags, ref UIntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, UIntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern bool CreateProcess(string exe, StringBuilder command, IntPtr processSecurity, IntPtr threadSecurity,
        bool inherit, uint flags, IntPtr environment, string directory, ref ExtendedStartup startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
    IntPtr handle;
    public List<string> CleanupErrors { get; } = new List<string>();
    public AirOwnedProfilerJob() {
        handle = CreateJobObject(IntPtr.Zero, null);
        if (handle == IntPtr.Zero) throw new Win32Exception();
        var info = new Limits(); info.Basic.Flags = 0x2000 | 0x200;
        info.JobMemory = new UIntPtr(6UL * 1024 * 1024 * 1024);
        if (!SetInformationJobObject(handle, 9, ref info, (uint)Marshal.SizeOf<Limits>())) {
            int error = Marshal.GetLastWin32Error(); Dispose(); throw new Win32Exception(error);
        }
    }
    public sealed class Child : IDisposable {
        IntPtr process, thread;
        public uint Id { get; private set; }
        internal Child(IntPtr p, IntPtr t, uint id) { process=p; thread=t; Id=id; }
        public void Resume() {
            if (ResumeThread(thread) != 1) throw new Win32Exception(Marshal.GetLastWin32Error(), "ResumeThread failed or unexpected suspend count");
        }
        public bool WaitForExit(uint milliseconds) {
            uint result=WaitForSingleObject(process, milliseconds);
            if (result == 0) return true;
            if (result == 258) return false;
            throw new Win32Exception();
        }
        public uint ExitCode { get { uint code; if (!GetExitCodeProcess(process, out code)) throw new Win32Exception(); return code; } }
        public void Terminate() {
            if (WaitForExit(0)) return;
            if (!TerminateProcess(process, 1)) {
                int error=Marshal.GetLastWin32Error();
                // Job closure can already be terminating this process (ERROR_ACCESS_DENIED).
                if (!WaitForExit(5000)) throw new Win32Exception(error);
            }
        }
        public void Dispose() {
            Exception failure=null;
            try { Close(ref thread); } catch (Exception e) { failure=e; }
            try { Close(ref process); } catch (Exception e) { failure=failure == null ? e : new AggregateException(failure,e); }
            if (failure != null) throw failure;
        }
    }
    static void Close(ref IntPtr value) {
        if (value == IntPtr.Zero || value == new IntPtr(-1)) return;
        if (!CloseHandle(value)) throw new Win32Exception();
        value=IntPtr.Zero;
    }
    // Windows CRT quoting, including embedded quotes and trailing backslashes.
    public static string Quote(string value) {
        var result=new StringBuilder("\""); int slashes=0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { result.Append('\\', slashes*2+1); result.Append(c); }
            else { result.Append('\\', slashes); result.Append(c); }
            slashes=0;
        }
        result.Append('\\', slashes*2); return result.Append('"').ToString();
    }
    public Child StartSuspended(string exe, string[] arguments, string directory, string stdout, string stderr) {
        if (handle == IntPtr.Zero) throw new ObjectDisposedException("AirOwnedProfilerJob");
        IntPtr input=IntPtr.Zero, output=IntPtr.Zero, error=IntPtr.Zero, list=IntPtr.Zero, handles=IntPtr.Zero, jobs=IntPtr.Zero;
        bool initialized=false;
        try {
            var security=new Security { Size=Marshal.SizeOf<Security>(), Inherit=1 };
            input=CreateFile("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero);
            output=CreateFile(stdout, 0x40000000, 1, ref security, 1, 0, IntPtr.Zero);
            error=CreateFile(stderr, 0x40000000, 1, ref security, 1, 0, IntPtr.Zero);
            foreach (var file in new[] {input,output,error}) if (file == new IntPtr(-1)) throw new Win32Exception();
            UIntPtr bytes=UIntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref bytes);
            list=Marshal.AllocHGlobal(checked((int)bytes.ToUInt64()));
            if (!InitializeProcThreadAttributeList(list, 2, 0, ref bytes)) throw new Win32Exception();
            initialized=true;
            handles=Marshal.AllocHGlobal(3*IntPtr.Size);
            Marshal.WriteIntPtr(handles, 0, input); Marshal.WriteIntPtr(handles, IntPtr.Size, output); Marshal.WriteIntPtr(handles, 2*IntPtr.Size, error);
            jobs=Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobs, handle);
            // Explicit inherited handles only; atomic Job assignment closes even the suspended orphan gap.
            if (!UpdateProcThreadAttribute(list, 0, new IntPtr(0x20002), handles, new UIntPtr((uint)(3*IntPtr.Size)), IntPtr.Zero, IntPtr.Zero) ||
                !UpdateProcThreadAttribute(list, 0, new IntPtr(0x2000D), jobs, new UIntPtr((uint)IntPtr.Size), IntPtr.Zero, IntPtr.Zero)) throw new Win32Exception();
            var startup=new ExtendedStartup(); startup.Startup.Size=Marshal.SizeOf<ExtendedStartup>();
            startup.Startup.Flags=0x100; startup.Startup.Input=input; startup.Startup.Output=output; startup.Startup.Error=error; startup.Attributes=list;
            var command=new StringBuilder(Quote(exe)); foreach (string arg in arguments) command.Append(' ').Append(Quote(arg));
            ProcessInfo info;
            if (!CreateProcess(exe, command, IntPtr.Zero, IntPtr.Zero, true, 0x08080004, IntPtr.Zero, directory, ref startup, out info)) throw new Win32Exception();
            return new Child(info.Process, info.Thread, info.Id);
        } finally {
            // All resources here are local, never handles belonging to another application.
            if (initialized) DeleteProcThreadAttributeList(list);
            if (list != IntPtr.Zero) Marshal.FreeHGlobal(list);
            if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
            if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs);
            // Kernel closes these in the parent; child has its own inherited copies.
            foreach (var file in new[] {input,output,error}) {
                if (file != IntPtr.Zero && file != new IntPtr(-1) && !CloseHandle(file))
                    CleanupErrors.Add("Parent redirected handle close: " + new Win32Exception().Message);
            }
        }
    }
    public void Dispose() {
        if (handle == IntPtr.Zero) return;
        Exception failure=null;
        // Terminate the entire owned tree even if closing the Job handle fails.
        if (!TerminateJobObject(handle, 1)) failure=new Win32Exception();
        try { Close(ref handle); } catch (Exception e) { failure=failure == null ? e : new AggregateException(failure,e); }
        if (failure != null) throw failure;
    }
}
'@
}
