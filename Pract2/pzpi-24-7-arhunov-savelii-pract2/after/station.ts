export class BikeStation {
  availableDocks(capacity: number, occupied: number) {
    return capacity - occupied;
  }

  canReturnBike(capacity: number, occupied: number) {
    return this.availableDocks(capacity, occupied) > 0;
  }
}
