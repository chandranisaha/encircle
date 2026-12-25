// The capture screen: a frozen picture of every monitor that the user draws on.
// Written for the C# 5 compiler that comes with Windows PowerShell.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace Encircle {
  public class Overlay : Form {
    const int MaxEdge = 1500;   // longest side of the saved picture
    const int MinSize = 8;      // smaller than this counts as a click
    const int MaxQuestion = 500;
    static readonly Color Accent = Color.FromArgb(122, 102, 255);

    readonly Bitmap shot;
    readonly Bitmap dimmed;
    readonly List<Rectangle> windows;
    readonly Rectangle[] screens;
    readonly float ui;          // display scale, 1 = 100%
    readonly int timeoutMs;
    readonly Font font;
    readonly Timer timer = new Timer();
    readonly List<Point> points = new List<Point>();
    Point[] loop;
    Rectangle selection;
    Rectangle hover;
    Point pointer;
    bool drawing;
    int lastInput = Environment.TickCount;

    public string Status { get; private set; }
    public string Question { get; private set; }
    public Rectangle Selection { get { return selection; } }

    // All rectangles are relative to the top left corner of the picture.
    public Overlay(Bitmap shot, Rectangle bounds, Rectangle[] screens, List<Rectangle> windows, float ui, int timeoutSec) {
      this.shot = shot;
      this.screens = screens;
      this.windows = windows;
      this.ui = ui;
      timeoutMs = timeoutSec * 1000;
      Status = "cancelled";
      Question = "";
      dimmed = new Bitmap(shot.Width, shot.Height, PixelFormat.Format32bppPArgb);
      using (var g = Graphics.FromImage(dimmed))
      using (var shade = new SolidBrush(Color.FromArgb(132, 13, 12, 16))) {
        g.DrawImage(shot, new Rectangle(Point.Empty, shot.Size));
        g.FillRectangle(shade, 0, 0, shot.Width, shot.Height);
      }
      font = new Font("Segoe UI", 15f * ui, FontStyle.Regular, GraphicsUnit.Pixel);
      pointer = new Point(Cursor.Position.X - bounds.X, Cursor.Position.Y - bounds.Y);

      Text = "Encircle";
      AutoScaleMode = AutoScaleMode.None;
      FormBorderStyle = FormBorderStyle.None;
      StartPosition = FormStartPosition.Manual;
      ShowInTaskbar = false;
      TopMost = true;
      DoubleBuffered = true;
      KeyPreview = true;
      Cursor = Cursors.Cross;
      Bounds = bounds;

      timer.Interval = 250;
      timer.Tick += delegate {
        if (unchecked(Environment.TickCount - lastInput) > timeoutMs) Finish("timeout");
      };
    }

    public static Overlay Open(int timeoutSec) {
      SetThreadDpiAwarenessContext(new IntPtr(-4)); // real pixels on every monitor
      var all = SystemInformation.VirtualScreen;
      var screens = new List<Rectangle>();
      foreach (var s in Screen.AllScreens) screens.Add(Local(s.Bounds, all));
      var windows = FindWindows(all);
      var shot = new Bitmap(all.Width, all.Height, PixelFormat.Format32bppPArgb);
      float ui;
      using (var g = Graphics.FromImage(shot)) {
        g.CopyFromScreen(all.Location, Point.Empty, all.Size);
        ui = g.DpiX / 96f;
      }
      var overlay = new Overlay(shot, all, screens.ToArray(), windows, ui, timeoutSec);
      overlay.ShowDialog(); // unlike Application.Run, keeps the picture after closing
      return overlay;
    }

    static Rectangle Local(Rectangle r, Rectangle all) {
      r.Offset(-all.X, -all.Y);
      return r;
    }

    void Finish(string status) {
      Status = status;
      timer.Stop();
      Close();
    }

    protected override void OnShown(EventArgs e) {
      base.OnShown(e);
      lastInput = Environment.TickCount;
      timer.Start();
      Activate();
      SetForegroundWindow(Handle);
    }

    // ---------- mouse ----------

    protected override void OnMouseDown(MouseEventArgs e) {
      lastInput = Environment.TickCount;
      if (e.Button == MouseButtons.Right) { Finish("cancelled"); return; }
      if (e.Button != MouseButtons.Left) return;
      drawing = true;
      loop = null;
      selection = hover = Rectangle.Empty;
      points.Clear();
      points.Add(e.Location);
      pointer = e.Location;
      Invalidate();
    }

    protected override void OnMouseMove(MouseEventArgs e) {
      if (e.Location == pointer) return;
      lastInput = Environment.TickCount;
      pointer = e.Location;
      if (drawing) {
        points.Add(e.Location);
        Invalidate();
      } else if (selection.IsEmpty) {
        var r = WindowAt(e.Location);
        if (r != hover) { hover = r; Invalidate(); }
      }
    }

    protected override void OnMouseUp(MouseEventArgs e) {
      if (!drawing || e.Button != MouseButtons.Left) return;
      drawing = false;
      points.Add(e.Location);
      var drawn = Around(points);
      if (drawn.Width < MinSize && drawn.Height < MinSize) selection = WindowAt(e.Location);
      else if (IsBox()) selection = Clip(Box(points[0], e.Location));
      else {
        loop = points.ToArray();
        drawn.Inflate(4, 4);
        selection = Clip(drawn);
      }
      if (selection.Width < 2 || selection.Height < 2) { selection = Rectangle.Empty; loop = null; }
      Invalidate();
    }

    // ---------- keyboard ----------

    protected override bool ProcessCmdKey(ref Message msg, Keys key) {
      lastInput = Environment.TickCount;
      if (key == Keys.Escape) { Finish("cancelled"); return true; }
      if (key == Keys.Enter) { if (!selection.IsEmpty) Finish("ok"); return true; }
      if (key == (Keys.Control | Keys.A)) {
        loop = null;
        drawing = false;
        selection = ScreenAt(pointer);
        Invalidate();
        return true;
      }
      if (key == (Keys.Control | Keys.V)) {
        if (Clipboard.ContainsText()) Type(Clipboard.GetText());
        return true;
      }
      return base.ProcessCmdKey(ref msg, key);
    }

    protected override void OnKeyPress(KeyPressEventArgs e) {
      e.Handled = true;
      if (e.KeyChar != '\b') { Type(e.KeyChar.ToString()); return; }
      if (Question.Length == 0) return;
      int cut = Question.Length > 1 && char.IsLowSurrogate(Question[Question.Length - 1]) ? 2 : 1;
      Question = Question.Substring(0, Question.Length - cut);
      Invalidate();
    }

    void Type(string text) {
      var b = new StringBuilder(Question);
      foreach (var c in text.Replace("\r\n", " ").Replace('\n', ' ').Replace('\t', ' '))
        if (!char.IsControl(c) && b.Length < MaxQuestion) b.Append(c);
      Question = b.ToString();
      Invalidate();
    }

    // ---------- selection ----------

    // Shift or a nearly straight drag means a box, as in the Encircle app.
    bool IsBox() {
      if ((ModifierKeys & Keys.Shift) != 0) return true;
      double length = 0;
      for (int i = 1; i < points.Count; i++) length += Distance(points[i - 1], points[i]);
      return length > 0 && Distance(points[0], points[points.Count - 1]) / length > 0.82;
    }

    static double Distance(Point a, Point b) {
      double x = a.X - b.X, y = a.Y - b.Y;
      return Math.Sqrt(x * x + y * y);
    }

    static Rectangle Box(Point a, Point b) {
      return Rectangle.FromLTRB(Math.Min(a.X, b.X), Math.Min(a.Y, b.Y), Math.Max(a.X, b.X), Math.Max(a.Y, b.Y));
    }

    static Rectangle Around(List<Point> list) {
      int l = int.MaxValue, t = int.MaxValue, r = int.MinValue, b = int.MinValue;
      foreach (var p in list) {
        l = Math.Min(l, p.X); t = Math.Min(t, p.Y);
        r = Math.Max(r, p.X); b = Math.Max(b, p.Y);
      }
      return Rectangle.FromLTRB(l, t, r, b);
    }

    Rectangle Clip(Rectangle r) { return Rectangle.Intersect(r, new Rectangle(Point.Empty, shot.Size)); }

    Rectangle ScreenAt(Point p) {
      foreach (var s in screens) if (s.Contains(p)) return s;
      return screens[0];
    }

    // The windows are listed front to back, so the first match is the one the user sees.
    Rectangle WindowAt(Point p) {
      foreach (var w in windows) if (w.Contains(p)) return Rectangle.Intersect(w, ScreenAt(p));
      return ScreenAt(p);
    }

    public Size Save(string file) {
      double k = Math.Min(1.0, (double)MaxEdge / Math.Max(selection.Width, selection.Height));
      var size = new Size(Math.Max(1, (int)Math.Round(selection.Width * k)), Math.Max(1, (int)Math.Round(selection.Height * k)));
      using (var picture = new Bitmap(size.Width, size.Height, PixelFormat.Format24bppRgb))
      using (var g = Graphics.FromImage(picture))
      using (var edges = new ImageAttributes()) {
        edges.SetWrapMode(WrapMode.TileFlipXY);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.DrawImage(shot, new Rectangle(Point.Empty, size), selection.X, selection.Y, selection.Width, selection.Height, GraphicsUnit.Pixel, edges);
        picture.Save(file, ImageFormat.Png);
      }
      return size;
    }

    // ---------- drawing ----------

    protected override void OnPaintBackground(PaintEventArgs e) { }

    protected override void OnPaint(PaintEventArgs e) {
      var g = e.Graphics;
      g.DrawImage(dimmed, new Rectangle(Point.Empty, dimmed.Size));
      var clear = !selection.IsEmpty ? selection : drawing && IsBox() ? Clip(Box(points[0], pointer)) : drawing ? Rectangle.Empty : hover;
      if (!clear.IsEmpty) g.DrawImage(shot, clear, clear, GraphicsUnit.Pixel);

      g.SmoothingMode = SmoothingMode.AntiAlias;
      using (var pen = new Pen(Accent, 3f * ui)) {
        pen.LineJoin = LineJoin.Round;
        pen.StartCap = pen.EndCap = LineCap.Round;
        if (loop != null) g.DrawPolygon(pen, loop);
        else if (drawing && !IsBox() && points.Count > 1) g.DrawLines(pen, points.ToArray());
        else if (!clear.IsEmpty) g.DrawRectangle(pen, clear);
      }
      DrawBar(g);
    }

    // The bar with the instructions, or the question while the user types.
    void DrawBar(Graphics g) {
      var area = ScreenAt(selection.IsEmpty ? pointer : new Point(selection.X + selection.Width / 2, selection.Y + selection.Height / 2));
      string help = selection.IsEmpty
        ? "Circle something, drag a box or click a window.  Ctrl+A: whole screen.  Esc: cancel"
        : "Type a question, or just press Enter.  Draw again to change it.  Esc: cancel";
      string text = Question.Length > 0 ? Question + "|" : help;
      int pad = (int)(16 * ui), width = Math.Min((int)(700 * ui), area.Width - 2 * pad);
      g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
      var lines = g.MeasureString(text, font, width - 2 * pad);
      int height = (int)Math.Ceiling(lines.Height) + 2 * pad;
      var bar = new Rectangle(area.X + (area.Width - width) / 2, area.Bottom - height - (int)(56 * ui), width, height);
      if (!selection.IsEmpty && bar.IntersectsWith(selection) && selection.Top - area.Top > height + 2 * pad) bar.Y = area.Top + pad;
      using (var shape = Rounded(bar, (int)(12 * ui)))
      using (var fill = new SolidBrush(Color.FromArgb(244, 23, 22, 27)))
      using (var edge = new Pen(Color.FromArgb(90, 255, 255, 255)))
      using (var ink = new SolidBrush(Color.White)) {
        g.FillPath(fill, shape);
        g.DrawPath(edge, shape);
        g.DrawString(text, font, ink, new RectangleF(bar.X + pad, bar.Y + pad, width - 2 * pad, lines.Height + 2));
      }
    }

    static GraphicsPath Rounded(Rectangle r, int radius) {
      int d = radius * 2;
      var p = new GraphicsPath();
      p.AddArc(r.X, r.Y, d, d, 180, 90);
      p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
      p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
      p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
      p.CloseFigure();
      return p;
    }

    protected override void Dispose(bool disposing) {
      if (disposing) { timer.Dispose(); font.Dispose(); dimmed.Dispose(); shot.Dispose(); }
      base.Dispose(disposing);
    }

    // ---------- Windows ----------

    static List<Rectangle> FindWindows(Rectangle all) {
      var found = new List<Rectangle>();
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || IsIconic(h) || GetWindowTextLength(h) == 0) return true;
        int hidden;
        if (DwmGetWindowAttribute(h, 14, out hidden, 4) == 0 && hidden != 0) return true; // on another desktop
        RECT r;
        if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) return true; // bounds without the shadow
        if (r.R - r.L >= 24 && r.B - r.T >= 24) found.Add(Local(Rectangle.FromLTRB(r.L, r.T, r.R, r.B), all));
        return true;
      }, IntPtr.Zero);
      return found;
    }

    delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  }
}
