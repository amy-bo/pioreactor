import React from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TextDecoder, TextEncoder } from "util";
import dayjs from "dayjs";

global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;

const mockFetchTaskResult = jest.fn();

jest.mock("../providers/MQTTContext", () => ({
  useMQTT: () => ({
    client: null,
    subscribeToTopic: jest.fn(),
    unsubscribeFromTopic: jest.fn(),
  }),
}));

jest.mock("../utils/tasks", () => {
  const actual = jest.requireActual("../utils/tasks");
  return {
    ...actual,
    fetchTaskResult: (...args) => mockFetchTaskResult(...args),
  };
});

const { MemoryRouter } = require("react-router");
const CameraPanel = require("../components/CameraPanel").default;


function ControlledCameraPanel({ initialStatus, ...props }) {
  const [status, setStatus] = React.useState(initialStatus);
  return <CameraPanel {...props} status={status} onStatusChange={setStatus} />;
}

describe("CameraPanel", () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.resetAllMocks();
  });

  test("shows the latest photo metadata in the enlarged viewer", async () => {
    render(
      <MemoryRouter>
        <CameraPanel
          unit="unit-1"
          experiment="experiment-a"
          experimentStartTime="2026-06-11T10:30:00Z"
          status={{
            detection_status: "detected",
            latest_still: {
              image_id: "image-1",
              captured_at: "2026-06-11T12:00:00Z",
              capture_reason: "manual",
              experiment: "experiment-a",
            },
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("1.5 h")).toHaveAttribute(
      "aria-label",
      dayjs("2026-06-11T12:00:00Z").format("YYYY-MM-DD HH:mm:ss"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Latest camera snapshot for unit-1" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("unit-1")).toBeInTheDocument();
    expect(within(dialog).getByText("image-1")).toBeInTheDocument();
    expect(within(dialog).getByText(
      dayjs("2026-06-11T12:00:00Z").format("YYYY-MM-DD HH:mm:ss"),
    )).toBeInTheDocument();
    const captureReasonIcon = within(dialog).getByRole("img", { name: "Manual snapshot" });
    fireEvent.mouseOver(captureReasonIcon);
    expect(await screen.findByRole("tooltip", { name: "Manual snapshot" })).toBeInTheDocument();
  });

  test("loads status and the latest snapshot from the selected experiment", async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          detection_status: "detected",
          latest_still: {
            image_id: "image-1",
            captured_at: "2026-06-11T12:00:00Z",
            experiment: "experiment-a",
          },
        }),
      }),
    );

    render(
      <MemoryRouter>
        <CameraPanel unit="unit-1" experiment="experiment-a" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/workers/unit-1/camera/experiments/experiment-a/status",
        expect.objectContaining({ signal: expect.anything() }),
      );
    });
    expect(await screen.findByAltText("Latest camera snapshot for unit-1")).toHaveAttribute(
      "src",
      "/api/workers/unit-1/camera/experiments/experiment-a/stills/image-1.jpg",
    );
  });

  test("uses a low-frequency recovery refresh when it owns the request", async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          detection_status: "detected",
          latest_still: null,
          snapshot_interval_minutes: 1,
        }),
      }),
    );

    render(
      <MemoryRouter>
        <CameraPanel unit="unit-1" experiment="experiment-a" />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText("No camera snapshot")).toBeInTheDocument();

    await act(async () => {
      jest.advanceTimersByTime(5 * 60 * 1000);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });
  });

  test("updates automatic snapshots through the worker settings route", async () => {
    mockFetchTaskResult.mockResolvedValue({
      result: {
        "unit-1": { ok: true, value: { auto_capture_enabled: false } },
      },
    });

    render(
      <MemoryRouter>
        <ControlledCameraPanel
          unit="unit-1"
          experiment="experiment-a"
          initialStatus={{ detection_status: "detected", auto_capture_enabled: true }}
        />
      </MemoryRouter>,
    );

    const automaticStillsSwitch = screen.getByRole("switch", { name: "Capture snapshots automatically" });
    expect(automaticStillsSwitch).toBeChecked();

    fireEvent.click(automaticStillsSwitch);

    expect(mockFetchTaskResult).toHaveBeenCalledWith(
      "/api/workers/unit-1/camera/settings",
      {
        fetchOptions: {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ auto_capture_enabled: false }),
        },
      },
    );
    await waitFor(() => expect(automaticStillsSwitch).not.toBeChecked());
  });

  test("disables the automatic snapshot switch when controls are disabled", () => {
    render(
      <MemoryRouter>
        <ControlledCameraPanel
          unit="unit-1"
          experiment="experiment-a"
          controlsDisabled
          initialStatus={{ detection_status: "detected", auto_capture_enabled: true }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("switch", { name: "Capture snapshots automatically" })).toBeDisabled();
  });

  test("restores automatic snapshots and explains a failed update", async () => {
    let rejectUpdate;
    mockFetchTaskResult.mockImplementation(
      () => new Promise((_resolve, reject) => {
        rejectUpdate = reject;
      }),
    );

    render(
      <MemoryRouter>
        <ControlledCameraPanel
          unit="unit-1"
          experiment="experiment-a"
          initialStatus={{ detection_status: "detected", auto_capture_enabled: true }}
        />
      </MemoryRouter>,
    );

    const automaticStillsSwitch = screen.getByRole("switch", { name: "Capture snapshots automatically" });
    fireEvent.click(automaticStillsSwitch);

    expect(automaticStillsSwitch).not.toBeChecked();
    expect(automaticStillsSwitch).toBeDisabled();

    rejectUpdate(new Error("Worker could not save the setting."));

    expect(await screen.findByText(/Could not update automatic snapshots/)).toHaveTextContent(
      "Could not update automatic snapshots. Worker could not save the setting.",
    );
    expect(automaticStillsSwitch).toBeChecked();
    expect(automaticStillsSwitch).not.toBeDisabled();
  });

  test("distinguishes an unknown detection result from a missing camera", () => {
    render(
      <MemoryRouter>
        <CameraPanel
          unit="unit-1"
          experiment="experiment-a"
          status={{ detection_status: "unknown", latest_still: null }}
        />
      </MemoryRouter>,
    );

  });

  test("offers live video only when the unit can serve it", () => {
    render(
      <MemoryRouter>
        <CameraPanel
          unit="worker-1"
          experiment="experiment-a"
          status={{ detection_status: "detected", latest_still: null, live_available: false }}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("button", { name: "Show live video" })).not.toBeInTheDocument();
  });

  test("shows and stops live video from the leader camera", () => {
    render(
      <MemoryRouter>
        <CameraPanel
          unit="leader"
          experiment="experiment-a"
          status={{ detection_status: "detected", latest_still: null, live_available: true }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show live video" }));

    const liveVideo = screen.getByAltText("Live camera video for leader");
    expect(liveVideo.getAttribute("src")).toMatch(/^\/unit_api\/camera\/live\.mjpg\?t=\d+$/);
    expect(screen.getByText("Live")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Stop live video" }));

    expect(screen.queryByAltText("Live camera video for leader")).not.toBeInTheDocument();
    expect(screen.getByText("No camera snapshot")).toBeInTheDocument();
  });

  test("stops live video and explains when the stream fails", () => {
    render(
      <MemoryRouter>
        <CameraPanel
          unit="leader"
          experiment="experiment-a"
          status={{ detection_status: "detected", latest_still: null, live_available: true }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show live video" }));
    fireEvent.error(screen.getByAltText("Live camera video for leader"));

    expect(screen.queryByAltText("Live camera video for leader")).not.toBeInTheDocument();
    expect(screen.getByText(/Live video could not be started/)).toBeInTheDocument();
  });

  test("explains why the camera refused to start live video", async () => {
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            running: false,
            seconds_since_last_frame: null,
            seconds_since_ended: 0,
            ended_reason: "The camera at /dev/video0 does not offer MJPEG video.",
          }),
      }),
    );
    render(
      <MemoryRouter>
        <CameraPanel
          unit="leader"
          experiment="experiment-a"
          status={{ detection_status: "detected", latest_still: null, live_available: true }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show live video" }));
    fireEvent.error(screen.getByAltText("Live camera video for leader"));

    expect(
      await screen.findByText("Live video stopped: The camera at /dev/video0 does not offer MJPEG video."),
    ).toBeInTheDocument();
  });

  test.each([
    [
      "reaches its time limit",
      { seconds_since_last_frame: null, seconds_since_ended: 0.5, ended_reason: "max_duration" },
      2000,
      /Live video reached its time limit and stopped/,
    ],
    [
      "fails",
      { seconds_since_last_frame: null, seconds_since_ended: 0.5, ended_reason: "no cameras available" },
      2000,
      "Live video stopped: no cameras available",
    ],
    [
      "stops sending frames",
      { seconds_since_last_frame: 60, seconds_since_ended: 3600, ended_reason: "max_duration" },
      16000,
      /Live video stopped sending frames/,
    ],
  ])("returns to snapshots when live video %s", async (_name, liveStatus, afterMs, message) => {
    jest.useFakeTimers();
    global.fetch = jest.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ running: true, ...liveStatus }) }),
    );
    render(
      <MemoryRouter>
        <CameraPanel
          unit="leader"
          experiment="experiment-a"
          status={{ detection_status: "detected", latest_still: null, live_available: true }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show live video" }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(afterMs);
    });

    expect(global.fetch).toHaveBeenCalledWith("/unit_api/camera/live", { cache: "no-store" });
    expect(screen.queryByAltText("Live camera video for leader")).not.toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  test("keeps showing live video while frames keep arriving", async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            running: true,
            seconds_since_last_frame: 0.2,
            seconds_since_ended: null,
            ended_reason: null,
          }),
      }),
    );
    render(
      <MemoryRouter>
        <CameraPanel
          unit="leader"
          experiment="experiment-a"
          status={{ detection_status: "detected", latest_still: null, live_available: true }}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show live video" }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(60000);
    });

    expect(screen.getByAltText("Live camera video for leader")).toBeInTheDocument();
  });
});
