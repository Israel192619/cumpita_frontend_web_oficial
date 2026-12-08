import { Inject, Injectable } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Observable } from 'rxjs';
import { ConfirmDialogData, ConfirmDialog } from '../components/confirm-dialog/confirm-dialog';

@Injectable({
  providedIn: 'root',
})
export class ConfirmDialogService {
  constructor(@Inject(MatDialog) private dialog: MatDialog) {}

  confirm(data: ConfirmDialogData): Observable<boolean> {
    const dialogRef = this.dialog.open(ConfirmDialog, {
      width: 'min(440px, calc(100vw - 24px))',
      maxWidth: 'calc(100vw - 24px)',
      disableClose: true,
      ariaLabel: data.title,
      panelClass: 'confirm-dialog-panel',
      data
    });

    return dialogRef.afterClosed();
  }
}
