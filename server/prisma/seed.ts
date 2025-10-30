/// <reference types="node" />
import { AvailabilityStatus, PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

type OperatingWindow = {
  dayOfWeek: number;
  openTime: string;
  closeTime: string;
};

type SeedLocation = {
  city: string;
  location: string;
  platform: string;
  url: string;
  initialStatus: AvailabilityStatus;
  timezone?: string;
  schedule?: OperatingWindow[];
};

async function main(): Promise<void> {
  const chain = await prisma.chain.upsert({
    where: { name: "Subway" },
    update: {},
    create: { name: "Subway" }
  });

  const defaultSchedule: OperatingWindow[] = Array.from({ length: 7 }).map((_, dayIndex) => ({
    dayOfWeek: dayIndex + 1,
    openTime: "10:00",
    closeTime: "22:00"
  }));

  const lateNightSchedule: OperatingWindow[] = Array.from({ length: 7 }).map((_, dayIndex) => ({
    dayOfWeek: dayIndex + 1,
    openTime: "09:30",
    closeTime: "02:30"
  }));

  const locations: SeedLocation[] = [
    {
      city: "Bengaluru",
      location: "HSR",
      platform: "Zomato",
      url: "https://www.zomato.com/bangalore/subway-hsr",
      initialStatus: AvailabilityStatus.AVAILABLE,
      timezone: "Asia/Kolkata",
      schedule: defaultSchedule
    },
    {
      city: "Bengaluru",
      location: "Lavelle Road",
      platform: "Zomato",
      url: "https://www.zomato.com/bangalore/subway-lavelle-road",
      initialStatus: AvailabilityStatus.AVAILABLE,
      timezone: "Asia/Kolkata",
      schedule: defaultSchedule
    },
    {
      city: "Bengaluru",
      location: "Brigade Road",
      platform: "Zomato",
      url: "https://www.zomato.com/bangalore/subway-brigade-road-bangalore",
      initialStatus: AvailabilityStatus.UNAVAILABLE,
      timezone: "Asia/Kolkata",
      schedule: defaultSchedule
    },
    {
      city: "Bengaluru",
      location: "Frazer Town",
      platform: "Zomato",
      url: "https://www.zomato.com/bangalore/subway-frazer-town",
      initialStatus: AvailabilityStatus.UNAVAILABLE,
      timezone: "Asia/Kolkata",
      schedule: lateNightSchedule
    },
    {
      city: "Bengaluru",
      location: "Magadi Road",
      platform: "Zomato",
      url: "https://www.zomato.com/bangalore/subway-magadi-road-bangalore",
      initialStatus: AvailabilityStatus.AVAILABLE,
      timezone: "Asia/Kolkata",
      schedule: defaultSchedule
    }
  ];

  for (const locationSeed of locations) {
    const existing = await prisma.location.findUnique({ where: { url: locationSeed.url } });

    const location =
      existing ??
      (await prisma.location.create({
        data: {
          chainId: chain.id,
          platform: locationSeed.platform,
          city: locationSeed.city,
          location: locationSeed.location,
          url: locationSeed.url,
          timezone: locationSeed.timezone ?? "Asia/Kolkata",
          currentStatus: locationSeed.initialStatus
        }
      }));

    await prisma.location.update({
      where: { id: location.id },
      data: {
        platform: locationSeed.platform,
        city: locationSeed.city,
        location: locationSeed.location,
        timezone: locationSeed.timezone ?? "Asia/Kolkata",
        isActive: true
      }
    });

    await prisma.operatingHour.deleteMany({ where: { locationId: location.id } });
    await prisma.operatingHour.createMany({
      data: (locationSeed.schedule ?? defaultSchedule).map((window) => ({
        locationId: location.id,
        dayOfWeek: window.dayOfWeek,
        openTime: window.openTime,
        closeTime: window.closeTime
      }))
    });
  }

  console.log("✅ Seed complete: chain ensured and locations synchronised");
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (err: unknown) => {
    console.error("❌ Seed failed:", err);
    await prisma.$disconnect();
    process.exit(1);
  });
