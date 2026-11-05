using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace AirDiagnostics {
  public sealed class PssReport {
    public string Status = "UNAVAILABLE";
    public string Scope = "One thread-context snapshot; not a CPU-time or GPU hardware profile";
    public int ProcessId;
    public int ThreadCount;
    public int ContextCount;
    public int CaptureError;
    public int WalkError;
    public int MarkerFreeError;
    public int SnapshotFreeError;
    public bool ProcessClosed;
    public bool SnapshotCreated;
    public bool MarkerCreated;
    public double CaptureMilliseconds;
    public bool ModuleInventoryStable;
    public string ModuleMappingErrorType;
    public bool WitnessContextObserved;
    public string WitnessModule;
    public long WitnessCpu100ns;
    public long ProcessCpu100ns;
    public string ProcessCpuReadStartUtc, ProcessCpuReadEndUtc, CaptureStartUtc, CaptureEndUtc;
    internal List<PssThreadObservation> ThreadObservations = new List<PssThreadObservation>();
    public Dictionary<string, int> InstructionModules = new Dictionary<string, int>();
  }

  public sealed class PssThreadObservation {
    public uint ThreadId;
    public long CreationFileTime, Cpu100ns;
    public string Module;
  }

  public sealed class PssContextSeries {
    public string Status = "CONTEXT_SERIES_OBSERVED";
    public string Scope = "Active-thread instruction module observations; NOT CPU-time percentages, call stacks or GPU hardware utilization";
    public string ModuleMappingPolicy = "best-effort-matching-endpoint-inventories";
    public int ProcessId, Captures, IntervalMilliseconds;
    public string StartUtc, EndUtc;
    public string ErrorType;
    public long ProcessCpuDelta100ns;
    public int WitnessActiveSamples, WitnessUnparkedSamples;
    public long WitnessCpuDelta100ns;
    public double MaximumProbeWallMilliseconds;
    public List<PssContextEpoch> Epochs = new List<PssContextEpoch>();
  }
  public sealed class PssContextEpoch {
    public string Utc;
    public double ElapsedMilliseconds, ProbeWallMilliseconds;
    public long ProcessCpu100ns;
    public string ProcessCpuReadStartUtc, ProcessCpuReadEndUtc, CaptureStartUtc, CaptureEndUtc;
    public Dictionary<string, int> ActiveThreadInstructionModules = new Dictionary<string, int>();
  }

  public sealed class PssSelfTestReport {
    public string Status = "SELF_TEST_FAILED";
    public PssReport Baseline, Busy, Recovered;
    public PssContextSeries ActiveSeries;
    public bool WorkerStopped;
    public string Scope = "Owned busy-thread context/control and cleanup, not real shader attribution";
  }

  public static class PssPreflight {
    [StructLayout(LayoutKind.Sequential)] struct FileTime { public uint Low, High; }
    [StructLayout(LayoutKind.Sequential)] struct ThreadEntry {
      public uint ExitStatus;
      public IntPtr TebBaseAddress;
      public uint ProcessId, ThreadId;
      public UIntPtr AffinityMask;
      public int Priority, BasePriority;
      public IntPtr LastSyscallFirstArgument;
      public ushort LastSyscallNumber;
      public FileTime CreateTime, ExitTime, KernelTime, UserTime;
      public IntPtr Win32StartAddress;
      public FileTime CaptureTime;
      public uint Flags;
      public ushort SuspendCount, SizeOfContextRecord;
      public IntPtr ContextRecord;
    }
    sealed class ModuleRange { public ulong Start, Size; public string Name; }
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint rights, bool inherit, uint id);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool IsWow64Process2(IntPtr process, out ushort machine, out ushort nativeMachine);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetProcessTimes(IntPtr process, out FileTime creation, out FileTime exit, out FileTime kernel, out FileTime user);
    [DllImport("kernel32.dll")] static extern uint PssCaptureSnapshot(IntPtr process, uint flags, uint contextFlags, out IntPtr snapshot);
    [DllImport("kernel32.dll")] static extern uint PssWalkMarkerCreate(IntPtr allocator, out IntPtr marker);
    [DllImport("kernel32.dll")] static extern uint PssWalkSnapshot(IntPtr snapshot, uint infoClass, IntPtr marker, out ThreadEntry entry, uint length);
    [DllImport("kernel32.dll")] static extern uint PssWalkMarkerFree(IntPtr marker);
    [DllImport("kernel32.dll")] static extern uint PssFreeSnapshot(IntPtr containingProcess, IntPtr snapshot);
    static long Time(FileTime value) { return unchecked((long)(((ulong)value.High << 32) | value.Low)); }

    static List<ModuleRange> Modules(int processId, PssReport report) {
      var modules = new List<ModuleRange>();
      try {
        using (var target = Process.GetProcessById(processId)) {
          foreach (ProcessModule module in target.Modules) modules.Add(new ModuleRange {
            Start = unchecked((ulong)module.BaseAddress.ToInt64()), Size = checked((ulong)module.ModuleMemorySize), Name = Path.GetFileName(module.ModuleName) });
        }
        modules.Sort((a, b) => a.Start.CompareTo(b.Start));
      } catch (Exception error) { report.ModuleMappingErrorType = error.GetType().Name; modules.Clear(); }
      return modules;
    }

    public static PssReport Probe(int processId, long expectedCreationFileTime) { return ProbeCore(processId, expectedCreationFileTime, 0); }

    static PssReport ProbeCore(int processId, long expectedCreationFileTime, uint witness) {
      if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows) || RuntimeInformation.ProcessArchitecture != Architecture.X64)
        throw new PlatformNotSupportedException("Windows x64 only");
      if (Marshal.SizeOf(typeof(ThreadEntry)) != 120 || Marshal.OffsetOf(typeof(ThreadEntry), "ContextRecord").ToInt32() != 112)
        throw new InvalidOperationException("PSS thread-entry ABI mismatch");
      var report = new PssReport { ProcessId = processId };
      // Only the existing target token's rights; no privilege adjustment/elevation.
      IntPtr process = OpenProcess(0x0400, false, checked((uint)processId));
      if (process == IntPtr.Zero) { report.CaptureError = Marshal.GetLastWin32Error(); return report; }
      IntPtr snapshot = IntPtr.Zero, marker = IntPtr.Zero;
      try {
        ushort machine, nativeMachine;
        if (!IsWow64Process2(process, out machine, out nativeMachine)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        if (machine != 0 || nativeMachine != 0x8664) throw new PlatformNotSupportedException("Target must be native AMD64");
        FileTime creation, exit, kernel, user;
        report.ProcessCpuReadStartUtc = DateTime.UtcNow.ToString("O");
        if (!GetProcessTimes(process, out creation, out exit, out kernel, out user)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        report.ProcessCpuReadEndUtc = DateTime.UtcNow.ToString("O");
        if (Time(creation) != expectedCreationFileTime) throw new InvalidOperationException("Target process identity changed");
        report.ProcessCpu100ns = checked(Time(kernel) + Time(user));
        var modules = Modules(processId, report);
        var clock = Stopwatch.StartNew();
        report.CaptureStartUtc = DateTime.UtcNow.ToString("O");
        report.CaptureError = checked((int)PssCaptureSnapshot(process, 0x00000180, 0x00100001, out snapshot));
        report.CaptureEndUtc = DateTime.UtcNow.ToString("O");
        report.CaptureMilliseconds = clock.Elapsed.TotalMilliseconds;
        if (report.CaptureError != 0) return report;
        if (snapshot == IntPtr.Zero) { report.Status = "INVALID_SNAPSHOT_HANDLE"; return report; }
        report.SnapshotCreated = true;
        var after = Modules(processId, report);
        report.ModuleInventoryStable = report.ModuleMappingErrorType == null && modules.Count > 0 && modules.Count == after.Count;
        if (report.ModuleInventoryStable) for (int i = 0; i < modules.Count; i++)
          if (modules[i].Start != after[i].Start || modules[i].Size != after[i].Size || modules[i].Name != after[i].Name) report.ModuleInventoryStable = false;
        uint code = PssWalkMarkerCreate(IntPtr.Zero, out marker);
        if (code != 0) { report.WalkError = checked((int)code); return report; }
        if (marker == IntPtr.Zero) { report.Status = "INVALID_WALK_MARKER"; return report; }
        report.MarkerCreated = true;
        while (true) {
          ThreadEntry entry;
          code = PssWalkSnapshot(snapshot, 3, marker, out entry, 120);
          if (code == 259) break;
          if (code != 0) { report.WalkError = checked((int)code); return report; }
          if (++report.ThreadCount > 4096 || entry.ProcessId != (uint)processId) throw new InvalidOperationException("Thread inventory/identity limit");
          if ((entry.Flags & 1) != 0 || entry.ExitStatus != 259 || entry.ContextRecord == IntPtr.Zero || entry.SizeOfContextRecord < 256) continue;
          uint flags = unchecked((uint)Marshal.ReadInt32(entry.ContextRecord, 48));
          if ((flags & 0x00100001) != 0x00100001) throw new InvalidOperationException("Unexpected context flags");
          ulong ip = unchecked((ulong)Marshal.ReadInt64(entry.ContextRecord, 248));
          if (ip == 0) continue;
          report.ContextCount++;
          string name = report.ModuleInventoryStable ? "<unmapped-or-JIT>" : "<module-inventory-unstable>";
          if (report.ModuleInventoryStable) foreach (var module in modules)
            if (ip >= module.Start && ip - module.Start < module.Size) { name = module.Name; break; }
          if (!report.InstructionModules.ContainsKey(name)) report.InstructionModules[name] = 0;
          report.InstructionModules[name]++;
          report.ThreadObservations.Add(new PssThreadObservation { ThreadId = entry.ThreadId,
            CreationFileTime = Time(entry.CreateTime), Cpu100ns = checked(Time(entry.KernelTime) + Time(entry.UserTime)), Module = name });
          if (witness != 0 && entry.ThreadId == witness) {
            report.WitnessContextObserved = true; report.WitnessModule = name;
            report.WitnessCpu100ns = checked(Time(entry.KernelTime) + Time(entry.UserTime));
          }
        }
        if (report.ContextCount > 0) report.Status = "SNAPSHOT_OBSERVED";
      } finally {
        try {
          if (report.MarkerCreated) report.MarkerFreeError = checked((int)PssWalkMarkerFree(marker));
        } finally {
          try {
            // Snapshot handles belong to the calling process, not the target.
            if (report.SnapshotCreated) report.SnapshotFreeError = checked((int)PssFreeSnapshot(GetCurrentProcess(), snapshot));
          } finally {
            report.ProcessClosed = CloseHandle(process);
            if (report.MarkerFreeError != 0 || report.SnapshotFreeError != 0 || !report.ProcessClosed) report.Status = "RETIREMENT_ERROR";
          }
        }
      }
      return report;
    }

    public static PssContextSeries Collect(int processId, long creation, int durationMilliseconds, int intervalMilliseconds) {
      return CollectCore(processId, creation, durationMilliseconds, intervalMilliseconds, 0, 0);
    }

    static PssContextSeries CollectCore(int processId, long creation, int durationMilliseconds, int intervalMilliseconds, uint witness, long witnessCreation) {
      if (durationMilliseconds < 1000 || durationMilliseconds > 120000 || intervalMilliseconds < 100
        || intervalMilliseconds > 2000 || durationMilliseconds / intervalMilliseconds > 600) throw new ArgumentOutOfRangeException("Sampling budget");
      var series = new PssContextSeries { ProcessId = processId, IntervalMilliseconds = intervalMilliseconds, StartUtc = DateTime.UtcNow.ToString("O") };
      var previous = new Dictionary<string, long>();
      long initialCpu = 0, finalCpu = 0;
      var clock = Stopwatch.StartNew();
      while (clock.ElapsedMilliseconds < durationMilliseconds && series.Captures < 600) {
        var probeClock = Stopwatch.StartNew();
        PssReport probe;
        try { probe = ProbeCore(processId, creation, 0); }
        catch (Exception error) { series.Status = "PROBE_FAILED"; series.ErrorType = error.GetType().Name; break; }
        double wall = probeClock.Elapsed.TotalMilliseconds;
        series.MaximumProbeWallMilliseconds = Math.Max(series.MaximumProbeWallMilliseconds, wall);
        if (probe.Status != "SNAPSHOT_OBSERVED") { series.Status = "PROBE_FAILED"; series.ErrorType = probe.Status + "/" + probe.CaptureError; break; }
        var epoch = new PssContextEpoch { Utc = DateTime.UtcNow.ToString("O"), ElapsedMilliseconds = clock.Elapsed.TotalMilliseconds,
          ProbeWallMilliseconds = wall, ProcessCpu100ns = probe.ProcessCpu100ns,
          ProcessCpuReadStartUtc = probe.ProcessCpuReadStartUtc, ProcessCpuReadEndUtc = probe.ProcessCpuReadEndUtc,
          CaptureStartUtc = probe.CaptureStartUtc, CaptureEndUtc = probe.CaptureEndUtc };
        var current = new Dictionary<string, long>();
        foreach (var thread in probe.ThreadObservations) {
          if (thread.CreationFileTime <= 0) continue;
          string key = thread.ThreadId + ":" + thread.CreationFileTime;
          long before;
          if (previous.TryGetValue(key, out before)) {
            if (thread.Cpu100ns < before) throw new InvalidOperationException("Thread CPU counter regressed");
            if (thread.Cpu100ns > before) {
              if (!epoch.ActiveThreadInstructionModules.ContainsKey(thread.Module)) epoch.ActiveThreadInstructionModules[thread.Module] = 0;
              epoch.ActiveThreadInstructionModules[thread.Module]++;
              if (witness != 0 && thread.ThreadId == witness && thread.CreationFileTime == witnessCreation) {
                series.WitnessActiveSamples++; series.WitnessCpuDelta100ns += thread.Cpu100ns - before;
                if (thread.Module != "ntdll.dll" && thread.Module != "win32u.dll"
                    && thread.Module != "<module-inventory-unstable>") series.WitnessUnparkedSamples++;
              }
            }
          }
          current.Add(key, thread.Cpu100ns);
        }
        previous = current;
        if (series.Captures == 0) initialCpu = probe.ProcessCpu100ns;
        finalCpu = probe.ProcessCpu100ns; series.Captures++; series.Epochs.Add(epoch);
        if (wall > 100) { series.Status = "PROBE_OVERHEAD_LIMIT"; break; }
        int remaining = (int)Math.Min(intervalMilliseconds - wall, durationMilliseconds - clock.ElapsedMilliseconds);
        if (remaining > 0) Thread.Sleep(remaining);
      }
      series.ProcessCpuDelta100ns = checked(finalCpu - initialCpu);
      if (series.Status == "CONTEXT_SERIES_OBSERVED" && series.Captures < 2) series.Status = "INSUFFICIENT_CONTEXT_SAMPLES";
      series.EndUtc = DateTime.UtcNow.ToString("O");
      return series;
    }

    public static PssSelfTestReport SelfTest() {
      int id; long creation;
      using (var own = Process.GetCurrentProcess()) { id = own.Id; creation = own.StartTime.ToUniversalTime().ToFileTimeUtc(); }
      var report = new PssSelfTestReport();
      report.Baseline = ProbeCore(id, creation, 0);
      if (report.Baseline.Status != "SNAPSHOT_OBSERVED") return report;
      int stop = 0; uint witness = 0;
      using (var started = new ManualResetEventSlim(false)) {
        var worker = new Thread(() => {
          witness = GetCurrentThreadId(); started.Set();
          long counter = 0;
          while (Volatile.Read(ref stop) == 0) counter++;
          GC.KeepAlive(counter);
        });
        worker.IsBackground = true; worker.Start();
        try {
          if (!started.Wait(1000)) throw new InvalidOperationException("Owned witness did not start");
          Thread.Sleep(100);
          report.Busy = ProbeCore(id, creation, witness);
          var identity = report.Busy.ThreadObservations.Find(t => t.ThreadId == witness);
          if (identity == null || identity.CreationFileTime <= 0) throw new InvalidOperationException("Owned witness identity missing");
          report.ActiveSeries = CollectCore(id, creation, 1000, 100, witness, identity.CreationFileTime);
        } finally { Volatile.Write(ref stop, 1); report.WorkerStopped = worker.Join(1000); }
      }
      if (!report.WorkerStopped) throw new InvalidOperationException("Owned witness did not retire");
      report.Recovered = ProbeCore(id, creation, 0);
      if (report.Baseline.Status == "SNAPSHOT_OBSERVED" && report.Busy.Status == "SNAPSHOT_OBSERVED"
        && report.Recovered.Status == "SNAPSHOT_OBSERVED" && report.Busy.WitnessContextObserved
        && report.Busy.WitnessCpu100ns > 0 && report.Busy.WitnessModule != "ntdll.dll"
        && report.Busy.WitnessModule != "win32u.dll" && report.Busy.ModuleInventoryStable && report.ActiveSeries.Status == "CONTEXT_SERIES_OBSERVED"
        && report.ActiveSeries.WitnessActiveSamples > 0 && report.ActiveSeries.WitnessUnparkedSamples > 0
        && report.ActiveSeries.WitnessCpuDelta100ns > 0) report.Status = "SNAPSHOT_OBSERVED";
      return report;
    }
  }
}
