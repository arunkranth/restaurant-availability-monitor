import { expect } from "chai";
import sinon from "sinon";
import request from "supertest";
import { AvailabilityStatus } from "@prisma/client";
import { createApp } from "../dist/app.js";

const sharedSecret = process.env.SCRAPER_SHARED_SECRET ?? "test-secret";

const buildPrismaStub = (sandbox) => {
  const makeResolved = (value) => sandbox.stub().resolves(value);
  const location = {
    findMany: sandbox.stub(),
    findUnique: sandbox.stub(),
    update: sandbox.stub(),
    count: sandbox.stub()
  };
  const operatingHour = {
    deleteMany: makeResolved({ count: 0 }),
    createMany: makeResolved({ count: 0 })
  };
  const availabilityCheck = {
    create: sandbox.stub(),
    findMany: sandbox.stub()
  };
  const alert = {
    findMany: sandbox.stub(),
    findUnique: sandbox.stub(),
    updateMany: makeResolved({ count: 0 }),
    create: sandbox.stub(),
    update: sandbox.stub()
  };

  const prismaStub = {
    location,
    operatingHour,
    availabilityCheck,
    alert,
    $transaction: sandbox.stub().callsFake(async (operations) => Promise.all(operations))
  };

  return prismaStub;
};

describe("API routes", () => {
  let sandbox;
  let prismaStub;
  let emailStub;
  let app;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    prismaStub = buildPrismaStub(sandbox);
    emailStub = sandbox.stub().resolves();
    app = createApp({ prismaClient: prismaStub, emailSender: emailStub });
  });

  afterEach(() => {
    sandbox.restore();
  });

  it("GET /api/locations returns active locations", async () => {
    const now = new Date();
    const locationId = "11111111-1111-1111-1111-111111111111";
    prismaStub.location.findMany.resolves([
      {
        id: locationId,
        chainId: "chain-1",
        chain: { name: "Test Chain" },
        platform: "TestPlatform",
        city: "TestCity",
        location: "TestLocation",
        url: "https://example.com",
        timezone: "Asia/Kolkata",
        isActive: true,
        currentStatus: AvailabilityStatus.AVAILABLE,
        lastCheckedAt: now,
        createdAt: now,
        updatedAt: now,
        checks: [],
        openingHours: [],
        alerts: []
      }
    ]);

    const res = await request(app).get("/api/locations").expect(200);

    expect(res.body.locations).to.have.lengthOf(1);
    expect(res.body.locations[0]).to.include({
      displayName: "Test Chain",
      city: "TestCity",
      location: "TestLocation",
      platform: "TestPlatform"
    });
  });

  it("GET /api/locations/:id/checks rejects invalid identifiers", async () => {
    await request(app).get("/api/locations/not-a-uuid/checks").expect(400);
  });

  it("POST /internal/checks records mismatches and creates alerts", async () => {
    const locationId = "22222222-2222-2222-2222-222222222222";
    const locationRecord = {
      id: locationId,
      chainId: "chain-1",
      chain: { name: "Test Chain" },
      platform: "TestPlatform",
      city: "TestCity",
      location: "TestLocation",
      url: "https://example.com/location",
      timezone: "Asia/Kolkata",
      isActive: true,
      currentStatus: AvailabilityStatus.AVAILABLE,
      lastCheckedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      alerts: [],
      checks: [],
      openingHours: []
    };

    prismaStub.location.findUnique.resolves(locationRecord);
    prismaStub.operatingHour.deleteMany.resolves({ count: 0 });
    prismaStub.operatingHour.createMany.resolves({ count: 0 });
    prismaStub.availabilityCheck.create.resolves({
      id: "check-1",
      locationId: locationRecord.id,
      status: AvailabilityStatus.UNAVAILABLE,
      observedAt: new Date(),
      expectedOpen: true,
      httpStatus: 200,
      durationMs: 1000,
      rawSignal: null
    });
    prismaStub.location.update.resolves(locationRecord);
    prismaStub.alert.updateMany.resolves({ count: 0 });
    const alertCreate = prismaStub.alert.create.resolves({ id: "alert-1" });
    prismaStub.alert.update.resolves({ id: "alert-1", emailSent: true });

    const res = await request(app)
      .post("/internal/checks")
      .set("x-scraper-secret", sharedSecret)
      .send({
        cycleStartedAt: new Date().toISOString(),
        checks: [
          {
            locationId,
            status: AvailabilityStatus.UNAVAILABLE,
            httpStatus: 200,
            durationMs: 1200,
            observedAt: new Date().toISOString(),
            expectedOpen: true,
            openingHours: [{ dayOfWeek: 1, openTime: "08:00", closeTime: "23:00" }]
          }
        ]
      })
      .expect(200);

    expect(res.body.recorded).to.deep.equal([
      { locationId: locationRecord.id, recorded: true, alertTriggered: true }
    ]);
    expect(alertCreate.calledOnce).to.be.true;
    expect(emailStub.calledOnce).to.be.true;
  });

  it("POST /internal/checks does not create alert when expectations match", async () => {
    const locationId = "33333333-3333-3333-3333-333333333333";
    const locationRecord = {
      id: locationId,
      chainId: "chain-2",
      chain: { name: "Test Chain" },
      platform: "TestPlatform",
      city: "TestCity",
      location: "TestLocation",
      url: "https://example.com/location",
      timezone: "Asia/Kolkata",
      isActive: true,
      currentStatus: AvailabilityStatus.UNAVAILABLE,
      lastCheckedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      alerts: [],
      checks: [],
      openingHours: []
    };

    prismaStub.location.findUnique.resolves(locationRecord);
    prismaStub.operatingHour.deleteMany.resolves({ count: 0 });
    prismaStub.operatingHour.createMany.resolves({ count: 0 });
    prismaStub.availabilityCheck.create.resolves({
      id: "check-2",
      locationId: locationRecord.id,
      status: AvailabilityStatus.UNAVAILABLE,
      observedAt: new Date(),
      expectedOpen: false,
      httpStatus: 200,
      durationMs: 800,
      rawSignal: null
    });
    prismaStub.location.update.resolves(locationRecord);
    const alertCreate = prismaStub.alert.create.resolves({ id: "alert-2" });
    prismaStub.alert.updateMany.resolves({ count: 0 });

    const res = await request(app)
      .post("/internal/checks")
      .set("x-scraper-secret", sharedSecret)
      .send({
        cycleStartedAt: new Date().toISOString(),
        checks: [
          {
            locationId,
            status: AvailabilityStatus.UNAVAILABLE,
            httpStatus: 200,
            durationMs: 900,
            observedAt: new Date().toISOString(),
            expectedOpen: false
          }
        ]
      })
      .expect(200);

    expect(res.body.recorded).to.deep.equal([
      { locationId: locationRecord.id, recorded: true, alertTriggered: false }
    ]);
    expect(alertCreate.called).to.be.false;
    expect(emailStub.called).to.be.false;
  });

  it("POST /internal/checks acknowledges active alert once location recovers", async () => {
    const locationId = "44444444-4444-4444-4444-444444444444";
    const previousAlert = {
      id: "alert-123",
      currentStatus: AvailabilityStatus.UNAVAILABLE,
      previousStatus: AvailabilityStatus.AVAILABLE,
      note: "Expected OPEN but observed UNAVAILABLE",
      triggeredAt: new Date(),
      acknowledgedAt: null
    };

    const locationRecord = {
      id: locationId,
      chainId: "chain-3",
      chain: { name: "Test Chain" },
      platform: "TestPlatform",
      city: "TestCity",
      location: "TestLocation",
      url: "https://example.com/location",
      timezone: "Asia/Kolkata",
      isActive: true,
      currentStatus: AvailabilityStatus.UNAVAILABLE,
      lastCheckedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      alerts: [previousAlert],
      checks: [],
      openingHours: []
    };

    prismaStub.location.findUnique.resolves(locationRecord);
    prismaStub.operatingHour.deleteMany.resolves({ count: 0 });
    prismaStub.operatingHour.createMany.resolves({ count: 0 });
    prismaStub.availabilityCheck.create.resolves({
      id: "check-3",
      locationId: locationRecord.id,
      status: AvailabilityStatus.AVAILABLE,
      observedAt: new Date(),
      expectedOpen: true,
      httpStatus: 200,
      durationMs: 600,
      rawSignal: null
    });
    prismaStub.location.update.resolves({ ...locationRecord, currentStatus: AvailabilityStatus.AVAILABLE });

    const alertCreate = prismaStub.alert.create.resolves({ id: "alert-new" });
    const updateManySpy = prismaStub.alert.updateMany.resolves({ count: 1 });

    const res = await request(app)
      .post("/internal/checks")
      .set("x-scraper-secret", sharedSecret)
      .send({
        cycleStartedAt: new Date().toISOString(),
        checks: [
          {
            locationId,
            status: AvailabilityStatus.AVAILABLE,
            httpStatus: 200,
            durationMs: 500,
            observedAt: new Date().toISOString(),
            expectedOpen: true
          }
        ]
      })
      .expect(200);

    expect(res.body.recorded).to.deep.equal([
      { locationId: locationRecord.id, recorded: true, alertTriggered: false }
    ]);
    expect(updateManySpy.calledOnce).to.be.true;
    expect(alertCreate.called).to.be.false;
    expect(emailStub.called).to.be.false;
  });

  it("PATCH /api/alerts/:id/ack rejects invalid identifiers", async () => {
    await request(app).patch("/api/alerts/not-a-uuid/ack").expect(400);
  });
});
