export class RentalPeriod {
  protected minutes: number;

  constructor(minutes: number) {
    this.minutes = minutes;
  }

  startedHours() {
    return Math.ceil(this.minutes / 60);
  }
}

export class BikeRental extends RentalPeriod {
  fee() {
    return this.startedHours() * 40;
  }
}
